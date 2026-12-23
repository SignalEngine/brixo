package app.hub.desk

import kotlin.math.sqrt

// "Know who it is": the pure part (no camera, no model), unit tested on the JVM. FaceEmbed.kt turns a face into a print:
// a row of numbers from the face model, length 1. Two prints of the same face point the same way, so their cosine is high.
// Only prints are kept (faces.txt in the app's private files). A picture of a face is never stored or sent anywhere.

data class Person(val name: String, val prints: List<FloatArray>)

sealed class WhoDecision {
    data class Known(val name: String, val score: Float, val tries: Int) : WhoDecision()
    data class Stranger(val score: Float, val tries: Int) : WhoDecision() // score: the best match seen, below the threshold
    class Off(val why: String) : WhoDecision() // the face model could not start (why = the error): the robot greets everyone until a retry works
}

// The face file and the numbers that belong to it. sameMin: while learning, a view this far from the others is not the same person.
// scaled: the input is (x-127.5)/127.5, else raw 0-255. Measured 22 Dec on LFW's gallery (311 people, tools/face/eval.py):
// PRIVATE at 0.40 names 0.05% of strangers and misses 0.44% of own photos; PUBLIC at 0.50 names 0.25% and misses 0.75%.
// sameMin sits 0.05 under the threshold (PUBLIC's was not measured on its own).
class FaceModel(val asset: String, val size: Int, val threshold: Float, val scaled: Boolean, val sameMin: Float) {
    companion object {
        val PRIVATE = FaceModel("w600k_mbf_h.onnx", 512, 0.40f, true, 0.35f)
        val PUBLIC = FaceModel("sface_h.onnx", 128, 0.50f, false, 0.45f)
        val CHOSEN = if (BuildConfig.PUBLIC_FACE_MODEL) PUBLIC else PRIVATE
    }
}

object FaceMatch {
    // Cosine a print must reach to be named. Chosen on LFW (numbers in vault/Features/hub.md):
    // naming a stranger is the worse mistake, so the threshold sits above almost every stranger pair.
    val THRESHOLD = FaceModel.CHOSEN.threshold
    val SIZE = FaceModel.CHOSEN.size

    fun unit(v: FloatArray): FloatArray {
        val n = sqrt(v.fold(0.0) { s, x -> s + x * x }).toFloat()
        return if (n > 0f) FloatArray(v.size) { v[it] / n } else v
    }

    fun cosine(a: FloatArray, b: FloatArray): Float { var s = 0f; for (i in a.indices) s += a[i] * b[i]; return s } // both are length 1

    // The person whose closest print is closest to this one, and that cosine. null: nobody enrolled.
    fun best(print: FloatArray, people: List<Person>): Pair<String, Float>? =
        people.flatMap { p -> p.prints.map { p.name to cosine(print, it) } }.maxByOrNull { it.second }
}

// One visit: from the first face to the next Away. It decides once: a name on the first try that matches, a stranger after
// maxTries usable prints with no match. A try is a frame where the platform detector saw a face; print is null when the face
// model could not use it (face too small, turned away). Those do not use up the budget, but after maxFrames tries in all
// (about 10 s of a face it can never use) it decides stranger, so the page is never left waiting for the whole visit.
class Who(private val people: List<Person>, private val threshold: Float = FaceMatch.THRESHOLD, private val maxTries: Int = 4, private val maxFrames: Int = 10) {
    private var tries = 0
    private var frames = 0
    private var top = -1f
    var decided: WhoDecision? = null
        private set
    val open get() = people.isNotEmpty() && decided == null

    fun onTry(print: FloatArray?): WhoDecision? {
        if (!open) return null
        frames++
        if (print != null) tries++
        val m = print?.let { FaceMatch.best(it, people) }
        if (m != null) top = maxOf(top, m.second)
        decided = when {
            m != null && m.second >= threshold -> WhoDecision.Known(m.first, m.second, frames)
            tries >= maxTries || frames >= maxFrames -> WhoDecision.Stranger(top, frames)
            else -> null
        }
        return decided
    }

    fun reset() { tries = 0; frames = 0; top = -1f; decided = null }
}

// faces.txt: one print a line, "name<TAB>n1,n2,...,n512". Names are trimmed and have no tabs or line breaks.
object FaceBook {
    fun parse(text: String): List<Person> {
        val byName = LinkedHashMap<String, MutableList<FloatArray>>()
        for (line in text.lineSequence()) {
            val tab = line.indexOf('\t'); if (tab <= 0) continue
            val nums = line.substring(tab + 1).split(',').mapNotNull { it.toFloatOrNull() }
            if (nums.size != FaceMatch.SIZE || nums.any { !it.isFinite() }) continue // a damaged line is skipped, not fatal
            byName.getOrPut(line.substring(0, tab)) { mutableListOf() }.add(FaceMatch.unit(nums.toFloatArray()))
        }
        return byName.map { (n, p) -> Person(n, p) }
    }

    fun format(people: List<Person>): String = buildString {
        for (p in people) for (e in p.prints) { append(p.name).append('\t'); e.joinTo(this, ",") { String.format(java.util.Locale.ROOT, "%.5f", it) }; append('\n') }
    }

    fun load(context: android.content.Context): List<Person> = file(context).takeIf { it.exists() }?.readText()?.let(::parse) ?: emptyList()
    fun save(context: android.content.Context, people: List<Person>) {
        val tmp = java.io.File(context.filesDir, "faces.txt.tmp"); tmp.writeText(format(people)); tmp.renameTo(file(context)) // whole file or nothing
    }
    private fun file(context: android.content.Context) = java.io.File(context.filesDir, "faces.txt")

    fun cleanName(raw: String): String = raw.replace(Regex("[\\t\\r\\n]"), " ").trim().take(30)

    // Prints for a name are added to any it has already (a second session adds views: glasses, other light).
    fun add(people: List<Person>, name: String, prints: List<FloatArray>): List<Person> =
        if (people.any { it.name == name }) people.map { if (it.name == name) Person(name, it.prints + prints) else it } else people + Person(name, prints)

    fun forget(people: List<Person>, name: String) = people.filter { it.name != name }
}

// Least-squares similarity (scale, turn, shift) that moves the face's points onto the model's template, in pixels.
// Returns a, b, tx, ty for x' = a x - b y + tx, y' = b x + a y + ty. Same closed form as tools/face/eval.py.
object FaceAlign {
    // The face model's 112 x 112 template: image-left eye, image-right eye, nose tip, mouth centre (x, y pairs).
    val TEMPLATE = floatArrayOf(38.2946f, 51.6963f, 73.5318f, 51.5014f, 56.0252f, 71.7366f, 56.1396f, 92.2848f)
    const val SIDE = 112

    fun similarity(src: FloatArray, dst: FloatArray = TEMPLATE): FloatArray {
        val n = src.size / 2
        var sx = 0.0; var sy = 0.0; var dx = 0.0; var dy = 0.0
        for (i in 0 until n) { sx += src[2 * i]; sy += src[2 * i + 1]; dx += dst[2 * i]; dy += dst[2 * i + 1] }
        sx /= n; sy /= n; dx /= n; dy /= n
        var nn = 0.0; var pa = 0.0; var pb = 0.0
        for (i in 0 until n) {
            val x = src[2 * i] - sx; val y = src[2 * i + 1] - sy; val u = dst[2 * i] - dx; val v = dst[2 * i + 1] - dy
            nn += x * x + y * y; pa += x * u + y * v; pb += x * v - y * u
        }
        val a = pa / nn; val b = pb / nn
        return floatArrayOf(a.toFloat(), b.toFloat(), (dx - (a * sx - b * sy)).toFloat(), (dy - (b * sx + a * sy)).toFloat())
    }
}
