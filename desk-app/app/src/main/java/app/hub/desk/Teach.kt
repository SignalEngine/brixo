package app.hub.desk

import kotlin.math.abs
import kotlin.math.sqrt

// "Teach Brixo" (was Jarvis until the 2026-11-30 rename): the steps of one run, the retake rule and the level check of one take. No Android imports: unit tested on the JVM.
// Plan: docs/superpowers/plans/2026-11-17-desk-teach-plan.md.
object TeachPlan {
    enum class Kind { JARVIS, TALK, HEY, RUNON, CMD }

    data class Step(val kind: Kind, val n: Int, val of: Int, val shown: Int = n) { // shown: the place in this run's step (a shorter command list numbers 1..of)
        private val nn: String get() = n.toString().padStart(2, '0')
        // the file name Hub takes (NAME_RE in hub/src/deskWakeClips.ts)
        val name: String get() = when (kind) { Kind.JARVIS -> "${WORD.lowercase()}-$nn.wav"; Kind.TALK -> "talk.wav"; Kind.HEY -> "hey-$nn.wav"; Kind.RUNON -> "run-on-$nn.wav"; Kind.CMD -> "cmd-$nn.wav" }
        val frames: Int get() = when (kind) { Kind.TALK -> TALK_FRAMES; Kind.RUNON -> RUNON_FRAMES; Kind.CMD -> CMD_MAX_FRAMES; else -> CLIP_FRAMES }
        // the samples kept and sent: a run-on is exactly 3.5 s, the first 56000 samples of its 44 frames
        // A command is as long as it took to say (CmdEnd), and never more than 5 s.
        val samples: Int get() = when (kind) { Kind.RUNON -> RUNON_SAMPLES; Kind.CMD -> CMD_MAX_SAMPLES; else -> frames * Wake.FRAME }
        // step 5 only: the command to read out; Hub checks it against its own copy (WAKE_CLIP_CMDS in hub/src/deskWakeClips.ts)
        val text: String? get() = if (kind == Kind.CMD) CMDS[n - 1] else null
        val counter: String get() = if (kind == Kind.TALK) "" else "$shown of $of"
        val maxRetakes: Int get() = if (kind == Kind.TALK) 1 else 3 // after this many "again", the next take is kept and flagged: a wrong limit can never block a run
    }

    const val WORD = "Brixo" // the wake word this run records; Hub takes jarvis-NN or brixo-NN (NAME_RE)
    const val JARVIS_CLIPS = 40
    const val HEY_CLIPS = 10
    const val RUNON_CLIPS = 10
    const val TOTAL = 81
    const val CLIP_FRAMES = 25       // 2.0 s = 32000 samples
    const val RUNON_FRAMES = 44      // 3.52 s read; the first 3.5 s is kept
    const val RUNON_SAMPLES = 56000  // 3.5 s: the name and a question in one breath
    const val TALK_FRAMES = 750      // 60 s = 960000 samples
    const val CMD_MAX_FRAMES = 63    // a command: 5.04 s read at most; the first 5 s is kept
    const val CMD_MAX_SAMPLES = 80000
    const val CMD_MIN_FRAMES = 13    // 1.04 s: Hub takes no command under 1 s, so "Next" waits for this
    const val CMD_QUIET_FRAMES = 13  // 1.04 s with no speech after speech ends a command
    const val SETTLE_FRAMES = 12     // about 1 s thrown away after the mic opens: the wake word hears a mic that has long been open
    const val INTRO_FRAMES = 75      // 6 s to read a step's first screen
    const val GAP_FRAMES = 10        // 0.8 s between clips
    const val AGAIN_FRAMES = 25      // 2 s to read "say it again"
    const val BEEP_SKIP_FRAMES = 6   // 0.48 s after the beep is asked for: the beep, also late through a Bluetooth speaker, is never in a clip
    const val POST_TRIES = 4
    val RETRY_MS = listOf(1000L, 2000L, 4000L)

    // Step 5, "Read these out": things he really says to Jarvis, one per clip, in this order.
    val CMDS = listOf(
        "what's the weather like", "how many people are in the spa", "add milk to the shopping list", "how many calories do I have left", "start a ten minute timer",
        "play noughts and crosses", "play rock paper scissors", "start the hoover", "hoover the kitchen", "turn on all the lights",
        "lights out", "what tasks do I have left today", "quiet mode", "talk mode", "how did I sleep",
        "tell me about my day", "will it rain tomorrow", "no, cancel that", "done stretching", "what's on my calendar tomorrow",
    )

    val STEPS: List<Step> = (1..JARVIS_CLIPS).map { Step(Kind.JARVIS, it, JARVIS_CLIPS) } + Step(Kind.TALK, 1, 1) +
        (1..HEY_CLIPS).map { Step(Kind.HEY, it, HEY_CLIPS) } + (1..RUNON_CLIPS).map { Step(Kind.RUNON, it, RUNON_CLIPS) } +
        CMDS.indices.map { Step(Kind.CMD, it + 1, CMDS.size) }

    // The other speaker's run skips the owner's health and task commands; the kept ones keep their cmd-NN number so the files match the same text.
    // The same list is OTHER_SKIP in hub/src/deskWakeClips.ts.
    val OTHER_SKIP = setOf(4, 12, 15, 16, 19, 20)
    fun steps(speaker: String): List<Step> {
        if (speaker != "other") return STEPS
        val keep = CMDS.indices.map { it + 1 }.filter { it !in OTHER_SKIP }
        return STEPS.filter { it.kind != Kind.CMD } + keep.mapIndexed { i, n -> Step(Kind.CMD, n, keep.size, i + 1) }
    }

    // Whole seconds left when frame i (from 0) of `frames` has just been read, rounded up.
    fun secondsLeft(frames: Int, i: Int): Int = ((frames - i) * Wake.FRAME + Wake.SAMPLE_RATE - 1) / Wake.SAMPLE_RATE
}

// Where a run is: which clip is next, and how many times it was asked again.
class TeachRun(speaker: String = "me") {
    val steps = TeachPlan.steps(speaker)
    var index = 0; private set
    var retakes = 0; private set
    val step: TeachPlan.Step? get() = steps.getOrNull(index)
    val done: Boolean get() = index >= steps.size

    // A take was recorded. true = keep it (send it, then call sent()). false = say "again": the clip number stays.
    fun keep(level: ClipLevel.Level): Boolean {
        if (level == ClipLevel.Level.OK || retakes >= step!!.maxRetakes) return true
        retakes++; return false
    }

    fun sent() { index++; retakes = 0 }
}

// When a command clip ends. `levels` = the rms of each 80 ms frame read so far in this take.
// Speech = a frame at 3 times the quietest frame of the take or more. The clip ends 1 s after the last such frame, at 5 s whatever was heard,
// or when "Next" was tapped (not before 1 s). With no speech at all it runs to 5 s, and the level check then calls it quiet.
object CmdEnd {
    fun done(levels: List<Double>, next: Boolean = false): Boolean {
        val n = levels.size
        if (n >= TeachPlan.CMD_MAX_FRAMES) return true
        if (n < TeachPlan.CMD_MIN_FRAMES) return false
        if (next) return true
        val speech = ClipLevel.BURST * maxOf(levels.min(), 1.0)
        val last = levels.indexOfLast { it >= speech }
        return last >= 0 && n - 1 - last >= TeachPlan.CMD_QUIET_FRAMES
    }
}

// One take: was something said, and did it clip? Relative, not an absolute level: his voice on the wake path can be small (call-mode speech was RMS 40 of 32768).
object ClipLevel {
    enum class Level { OK, QUIET, LOUD }
    const val CLIP_AT = 32700    // a sample this big is clipped
    const val CLIP_PER = 2000    // LOUD when 1 sample in 2000 or more is clipped (16 samples of a 2 s clip)
    const val SILENT_PEAK = 64   // below this the mic gave nothing
    const val BURST = 3.0        // a word: the loudest 80 ms is at least this many times the quietest 80 ms

    fun peak(pcm: ShortArray): Int { var p = 0; for (s in pcm) { val a = abs(s.toInt()); if (a > p) p = a }; return p }

    fun rms(pcm: ShortArray): Double { if (pcm.isEmpty()) return 0.0; var sum = 0.0; for (s in pcm) sum += s.toDouble() * s; return sqrt(sum / pcm.size) }

    fun check(pcm: ShortArray): Level {
        var clipped = 0
        for (s in pcm) if (abs(s.toInt()) >= CLIP_AT) clipped++
        if (pcm.isNotEmpty() && clipped.toLong() * CLIP_PER >= pcm.size) return Level.LOUD
        if (peak(pcm) < SILENT_PEAK) return Level.QUIET
        var lo = Double.MAX_VALUE; var hi = 0.0
        var i = 0
        while (i + Wake.FRAME <= pcm.size) {
            var sum = 0.0
            for (j in i until i + Wake.FRAME) sum += pcm[j].toDouble() * pcm[j]
            val r = sqrt(sum / Wake.FRAME)
            if (r < lo) lo = r
            if (r > hi) hi = r
            i += Wake.FRAME
        }
        return if (hi >= BURST * maxOf(lo, 1.0)) Level.OK else Level.QUIET
    }
}
