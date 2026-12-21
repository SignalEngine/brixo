package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.sin

class TeachTest {
    private val hubNames = Regex("^((jarvis|brixo)-(0[1-9]|[1-3]\\d|40)|hey-(0[1-9]|10)|run-on-(0[1-9]|10)|cmd-(0[1-9]|1\\d|20)|talk)\\.wav$") // the same whitelist as NAME_RE in hub/src/deskWakeClips.ts
    private fun clip(f: (Int) -> Int) = ShortArray(TeachPlan.CLIP_FRAMES * Wake.FRAME) { f(it).toShort() }
    private fun room(i: Int) = if (i % 2 == 0) 30 else -30
    // a 0.5 s "word" (a 300 Hz tone, peak 3000) from 0.6 s, over a quiet room
    private fun word(i: Int) = if (i in 9600 until 17600) (3000 * sin(2 * Math.PI * 300 * i / 16000)).toInt() else room(i)

    @Test fun `the plan is 40 jarvis, the talk, 10 hey, 10 run-on, 20 commands, with the names Hub takes`() {
        val names = TeachPlan.STEPS.map { it.name }
        assertEquals(81, names.size); assertEquals(TeachPlan.TOTAL, names.size); assertEquals(81, names.toSet().size)
        assertEquals("brixo-01.wav", names[0]); assertEquals("brixo-40.wav", names[39]); assertEquals("talk.wav", names[40]); assertEquals("hey-01.wav", names[41]); assertEquals("hey-10.wav", names[50])
        assertEquals("run-on-01.wav", names[51]); assertEquals("run-on-10.wav", names[60]); assertEquals("cmd-01.wav", names[61]); assertEquals("cmd-20.wav", names[80])
        assertTrue(names.all { hubNames.matches(it) })
        assertEquals("12 of 40", TeachPlan.STEPS[11].counter); assertEquals("", TeachPlan.STEPS[40].counter); assertEquals("3 of 10", TeachPlan.STEPS[43].counter); assertEquals("10 of 10", TeachPlan.STEPS[60].counter); assertEquals("7 of 20", TeachPlan.STEPS[67].counter)
        assertEquals(listOf(TeachPlan.Kind.JARVIS, TeachPlan.Kind.TALK, TeachPlan.Kind.HEY, TeachPlan.Kind.RUNON, TeachPlan.Kind.CMD), TeachPlan.STEPS.map { it.kind }.distinct())
    }

    @Test fun `The other speaker's run has 14 commands, same numbers and text as the first run's, counted 1 of 14`() {
        val n = TeachPlan.steps("other"); val cmds = n.filter { it.kind == TeachPlan.Kind.CMD }
        assertEquals(75, n.size); assertEquals(61, n.count { it.kind != TeachPlan.Kind.CMD })
        assertEquals(listOf(1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 13, 14, 17, 18), cmds.map { it.n })
        assertEquals("cmd-05.wav", cmds[3].name); assertEquals("start a ten minute timer", cmds[3].text); assertEquals("4 of 14", cmds[3].counter)
        assertEquals(TeachPlan.STEPS, TeachPlan.steps("me")); assertEquals("4 of 20", TeachPlan.STEPS[64].counter)
        val r = TeachRun("other"); var k = 0; while (!r.done) { r.sent(); k++ }; assertEquals(75, k)
    }

    @Test fun `a short clip is 2 s, a run-on 3_5 s, a command 5 s at most and the talk 60 s, as 16 kHz mono 16-bit WAV`() {
        for ((step, samples) in listOf(TeachPlan.STEPS[0] to 32000, TeachPlan.STEPS[40] to 960000, TeachPlan.STEPS[50] to 32000, TeachPlan.STEPS[51] to 56000, TeachPlan.STEPS[61] to 80000)) {
            assertTrue(step.frames * Wake.FRAME >= step.samples) // the frames read cover the samples kept
            val w = Wav.encode(ShortArray(step.samples), Wake.SAMPLE_RATE)
            val b = java.nio.ByteBuffer.wrap(w).order(java.nio.ByteOrder.LITTLE_ENDIAN)
            assertEquals(44 + samples * 2, w.size)
            assertEquals("RIFF", String(w, 0, 4)); assertEquals("WAVE", String(w, 8, 4)); assertEquals("data", String(w, 36, 4))
            assertEquals(1, b.getShort(20).toInt()); assertEquals(1, b.getShort(22).toInt()); assertEquals(16000, b.getInt(24)); assertEquals(16, b.getShort(34).toInt())
            assertEquals(samples * 2, b.getInt(40))
        }
    }

    @Test fun `silence is quiet, with peak 0`() {
        val z = clip { 0 }
        assertEquals(ClipLevel.Level.QUIET, ClipLevel.check(z)); assertEquals(0, ClipLevel.peak(z))
        assertEquals(ClipLevel.Level.QUIET, ClipLevel.check(ShortArray(0)))
    }

    @Test fun `a clipped clip is loud`() {
        assertEquals(ClipLevel.Level.LOUD, ClipLevel.check(clip { 32767 }))
        assertEquals(ClipLevel.Level.LOUD, ClipLevel.check(clip { if (it % 2 == 0) 32767 else -32768 }))
        assertEquals(32768, ClipLevel.peak(clip { -32768 }))
    }

    @Test fun `a word over a quiet room is ok`() { assertEquals(ClipLevel.Level.OK, ClipLevel.check(clip(::word))) }

    @Test fun `a room with no word is quiet, however loud its hum`() {
        assertEquals(ClipLevel.Level.QUIET, ClipLevel.check(clip(::room)))
        assertEquals(ClipLevel.Level.QUIET, ClipLevel.check(clip { if (it % 2 == 0) 2000 else -2000 }))
    }

    @Test fun `15 clipped samples of a 2 s clip are not loud, 16 are`() {
        assertEquals(ClipLevel.Level.OK, ClipLevel.check(clip { if (it < 15) 32767 else word(it) }))
        assertEquals(ClipLevel.Level.LOUD, ClipLevel.check(clip { if (it < 16) 32767 else word(it) }))
    }

    @Test fun `a bad take does not count, and the fourth take is kept whatever it is`() {
        val r = TeachRun()
        repeat(3) { assertFalse(r.keep(ClipLevel.Level.QUIET)); assertEquals(0, r.index); assertEquals(it + 1, r.retakes) }
        assertTrue(r.keep(ClipLevel.Level.LOUD)); assertEquals(3, r.retakes)
        r.sent(); assertEquals(1, r.index); assertEquals(0, r.retakes); assertEquals("brixo-02.wav", r.step!!.name)
        assertTrue(r.keep(ClipLevel.Level.OK)); assertEquals(0, r.retakes)
    }

    @Test fun `the talk is retaken once at most`() {
        val r = TeachRun(); repeat(40) { r.sent() }
        assertEquals(TeachPlan.Kind.TALK, r.step!!.kind)
        assertFalse(r.keep(ClipLevel.Level.QUIET)); assertTrue(r.keep(ClipLevel.Level.QUIET)); assertEquals(1, r.retakes)
    }

    @Test fun `the run is done after 81 sent`() {
        val r = TeachRun(); repeat(80) { r.sent() }
        assertFalse(r.done); assertEquals("cmd-20.wav", r.step!!.name); assertEquals(3, r.step!!.maxRetakes)
        r.sent(); assertTrue(r.done); assertEquals(null, r.step)
    }

    @Test fun `the reading clock counts 60 down to 1`() {
        assertEquals(60, TeachPlan.secondsLeft(750, 0)); assertEquals(60, TeachPlan.secondsLeft(750, 12)); assertEquals(59, TeachPlan.secondsLeft(750, 13)); assertEquals(1, TeachPlan.secondsLeft(750, 749))
    }

    @Test fun `the beep is never in a clip, and a run with no retakes is planned under 10 minutes`() {
        assertTrue(TeachPlan.BEEP_SKIP_FRAMES * 80 >= 480) // the beep (0.2 s at most) + a Bluetooth speaker's delay
        val frames = TeachPlan.SETTLE_FRAMES + 5 * TeachPlan.INTRO_FRAMES + 80 * TeachPlan.GAP_FRAMES + 81 * TeachPlan.BEEP_SKIP_FRAMES + TeachPlan.STEPS.sumOf { it.frames }
        assertTrue(frames * 80 <= 600_000) // every command at its 5 s limit
        assertEquals(4, TeachPlan.POST_TRIES); assertEquals(TeachPlan.POST_TRIES - 1, TeachPlan.RETRY_MS.size)
    }

    // Step 5's prompts, pinned here and in hub/test/desk-wakeclips.test.ts: Hub refuses a command clip whose text is not its own copy.
    @Test fun `the 20 commands of step 5 are these, in this order`() {
        assertEquals(listOf(
            "what's the weather like", "how many people are in the spa", "add milk to the shopping list", "how many calories do I have left", "start a ten minute timer",
            "play noughts and crosses", "play rock paper scissors", "start the hoover", "hoover the kitchen", "turn on all the lights",
            "lights out", "what tasks do I have left today", "quiet mode", "talk mode", "how did I sleep",
            "tell me about my day", "will it rain tomorrow", "no, cancel that", "done stretching", "what's on my calendar tomorrow",
        ), TeachPlan.CMDS)
        assertEquals(TeachPlan.CMDS, TeachPlan.STEPS.filter { it.kind == TeachPlan.Kind.CMD }.map { it.text })
        assertTrue(TeachPlan.STEPS.filter { it.kind != TeachPlan.Kind.CMD }.all { it.text == null })
    }

    // one 80 ms frame's level per entry: the room at 30, speech at 1500
    private fun cmdFrames(level: (Int) -> Double): Int { val seen = ArrayList<Double>(); while (!CmdEnd.done(seen)) seen.add(level(seen.size)); return seen.size }

    @Test fun `a command ends 1 s after the speech ends`() {
        assertEquals(30 + TeachPlan.CMD_QUIET_FRAMES, cmdFrames { if (it in 5 until 30) 1500.0 else 30.0 }) // speech in frames 5..29
        assertEquals(20 + TeachPlan.CMD_QUIET_FRAMES, cmdFrames { if (it < 20) 1500.0 else 30.0 })           // he spoke from the first frame
        assertEquals(40 + TeachPlan.CMD_QUIET_FRAMES, cmdFrames { if (it in 5 until 15 || it in 22 until 40) 1500.0 else 30.0 }) // a 0.56 s pause inside it does not end it
        assertTrue(TeachPlan.CMD_QUIET_FRAMES * 80 >= 1000)
    }

    @Test fun `speech with no end runs to 5 s`() {
        assertEquals(TeachPlan.CMD_MAX_FRAMES, cmdFrames { 1500.0 })
        assertEquals(TeachPlan.CMD_MAX_FRAMES, cmdFrames { if (it < 55) 30.0 else 1500.0 }) // started late: cut at 5 s
        assertTrue(TeachPlan.CMD_MAX_FRAMES * Wake.FRAME >= TeachPlan.CMD_MAX_SAMPLES); assertEquals(80000, TeachPlan.CMD_MAX_SAMPLES)
    }

    @Test fun `silence only runs to 5 s and is then quiet`() {
        assertEquals(TeachPlan.CMD_MAX_FRAMES, cmdFrames { 30.0 })
        assertEquals(TeachPlan.CMD_MAX_FRAMES, cmdFrames { 0.0 })
        assertEquals(ClipLevel.Level.QUIET, ClipLevel.check(ShortArray(TeachPlan.CMD_MAX_SAMPLES) { room(it).toShort() }))
    }

    @Test fun `Next ends a command now, but never under the 1 s Hub takes`() {
        val level = { i: Int -> if (i in 2 until 6) 1500.0 else 30.0 }
        val seen = ArrayList<Double>(); while (!CmdEnd.done(seen, next = true)) seen.add(level(seen.size))
        assertEquals(TeachPlan.CMD_MIN_FRAMES, seen.size); assertTrue(TeachPlan.CMD_MIN_FRAMES * Wake.FRAME >= 16000)
        assertTrue(CmdEnd.done(List(20) { 1500.0 }, next = true)); assertFalse(CmdEnd.done(List(20) { 1500.0 }))
    }

    @Test fun `a frame's level is its rms`() {
        assertEquals(30.0, ClipLevel.rms(ShortArray(Wake.FRAME) { room(it).toShort() }), 1e-9)
        assertEquals(0.0, ClipLevel.rms(ShortArray(0)), 0.0)
    }
}
