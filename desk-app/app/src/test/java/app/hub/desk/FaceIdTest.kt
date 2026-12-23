package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class FaceIdTest {
    private val rnd = Random(7)
    private fun randomPrint() = FaceMatch.unit(FloatArray(FaceMatch.SIZE) { rnd.nextFloat() - 0.5f })
    // a print at cosine ~c to base: mix base with a fresh direction
    private fun near(base: FloatArray, c: Float): FloatArray {
        val other = randomPrint(); val k = kotlin.math.sqrt(1 - c * c)
        return FaceMatch.unit(FloatArray(base.size) { base[it] * c + other[it] * k })
    }
    private val james = randomPrint()
    private val ana = randomPrint()
    private val book = listOf(Person("Robin", listOf(james, near(james, 0.8f))), Person("Ana", listOf(ana)))

    @Test fun `best picks the person with the closest print`() {
        val m = FaceMatch.best(near(james, 0.6f), book)!!
        assertEquals("Robin", m.first)
        assertEquals(0.6f, m.second, 0.06f)
        assertNull(FaceMatch.best(james, emptyList()))
    }

    @Test fun `a match on the first try names him at once`() {
        val w = Who(book)
        assertEquals(WhoDecision.Known("Robin", FaceMatch.cosine(james, james), 1), w.onTry(james))
        assertNull(w.onTry(james)) // decided once a visit
    }

    @Test fun `a stranger is decided after four usable prints with no match, an unusable frame does not use one up`() {
        val w = Who(book)
        assertNull(w.onTry(randomPrint()))
        assertNull(w.onTry(null))
        assertNull(w.onTry(randomPrint()))
        assertNull(w.onTry(randomPrint()))
        val d = w.onTry(randomPrint())
        assertTrue(d is WhoDecision.Stranger && d.tries == 5 && d.score < FaceMatch.THRESHOLD)
    }

    @Test fun `unusable frames do not shut him out, but ten of them end the wait`() {
        val w = Who(book)
        repeat(5) { assertNull(w.onTry(null)) }
        assertEquals("Robin", (w.onTry(near(james, 0.7f)) as WhoDecision.Known).name) // turned away for 5 s, then looks up
        w.reset()
        repeat(9) { assertNull(w.onTry(null)) }
        assertTrue(w.onTry(null) is WhoDecision.Stranger)
    }

    @Test fun `a late match still names him, and reset starts a new visit`() {
        val w = Who(book)
        assertNull(w.onTry(null))
        assertEquals("Robin", (w.onTry(near(james, 0.7f)) as WhoDecision.Known).name)
        w.reset()
        assertEquals("Ana", (w.onTry(near(ana, 0.7f)) as WhoDecision.Known).name)
    }

    @Test fun `just under the threshold is not a name`() {
        val w = Who(listOf(Person("Robin", listOf(james))), maxTries = 1)
        assertTrue(w.onTry(near(james, FaceMatch.THRESHOLD - 0.03f)) is WhoDecision.Stranger)
        val v = Who(listOf(Person("Robin", listOf(james))), maxTries = 1)
        assertTrue(v.onTry(near(james, FaceMatch.THRESHOLD + 0.03f)) is WhoDecision.Known)
    }

    @Test fun `nobody enrolled - face id stays out of the way`() {
        val w = Who(emptyList())
        assertTrue(!w.open)
        assertNull(w.onTry(james))
    }

    @Test fun `the face book round-trips, adds views, forgets, and skips damaged lines`() {
        val text = FaceBook.format(book)
        val back = FaceBook.parse(text + "Bad\t1,2,3\nno tab line\n")
        assertEquals(listOf("Robin", "Ana"), back.map { it.name })
        assertEquals(2, back[0].prints.size)
        assertEquals(1f, FaceMatch.cosine(back[0].prints[0], james), 1e-4f)
        val more = FaceBook.add(back, "Robin", listOf(randomPrint()))
        assertEquals(3, more[0].prints.size)
        assertEquals(listOf("Ana"), FaceBook.forget(more, "Robin").map { it.name })
        assertEquals("Mary Jo", FaceBook.cleanName("  Mary\tJo\n"))
    }

    @Test fun `alignment matches the eval script`() {
        // golden numbers from tools/face/eval.py similarity(), cross-checked with numpy lstsq
        val t = FaceAlign.similarity(floatArrayOf(300f, 400f, 420f, 380f, 365f, 470f, 372f, 540f))
        val want = floatArrayOf(0.27337f, 0.02795f, -31.07159f, -65.71094f)
        for (i in 0..3) assertEquals(want[i], t[i], 1e-3f)
        // the template onto itself is no move at all
        val id = FaceAlign.similarity(FaceAlign.TEMPLATE)
        assertEquals(1f, id[0], 1e-5f); assertEquals(0f, id[1], 1e-5f); assertEquals(0f, id[2], 1e-3f); assertEquals(0f, id[3], 1e-3f)
    }

    @Test fun `each face file keeps its own numbers, whichever this build uses`() {
        val a = FaceModel.PRIVATE; val b = FaceModel.PUBLIC
        assertEquals(listOf("w600k_mbf_h.onnx", "sface_h.onnx"), listOf(a.asset, b.asset))
        assertEquals(listOf(512, 128), listOf(a.size, b.size))
        assertEquals(listOf(0.40f, 0.50f), listOf(a.threshold, b.threshold))
        assertEquals(listOf(true, false), listOf(a.scaled, b.scaled))
        assertEquals(listOf(0.35f, 0.45f), listOf(a.sameMin, b.sameMin))
    }
}
