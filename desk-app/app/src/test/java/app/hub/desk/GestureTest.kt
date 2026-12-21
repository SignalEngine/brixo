package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin

class GestureTest {
    // A synthetic hand. wx, wy: the wrist. size: wrist to middle knuckle. angle: where the fingers point, degrees from level (90 = straight up).
    // spread: index tip to pinky tip, in hand sizes. curled: the 4 fingers folded into the palm. side: 1 or -1, a right or a left hand (mirrored).
    private fun hand(wx: Float, wy: Float, ms: Long = 0, size: Float = 0.1f, angle: Float = 90f, spread: Float = 1.4f, curled: Boolean = false, side: Int = 1): HandFrame {
        val a = Math.toRadians(angle.toDouble())
        val ux = side * cos(a).toFloat(); val uy = -sin(a).toFloat() // along the fingers (image y is down)
        val vx = side * -uy; val vy = side * ux                      // across the palm, index to pinky
        fun pt(along: Float, across: Float) = Pt(wx + size * (along * ux + across * vx), wy + size * (along * uy + across * vy))
        fun mix(p: Pt, q: Pt, t: Float) = Pt(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t)
        val pts = mutableListOf(pt(0f, 0f), pt(.25f, -.35f), pt(.5f, -.6f), pt(.75f, -.75f), pt(.95f, -.85f)) // wrist + thumb
        for (k in listOf(-.45f, -.1f, .2f, .55f)) { // index, middle, ring, pinky
            val mcp = pt(1f, k * .7f)
            if (curled) pts += listOf(mcp, pt(1.4f, k * .7f), pt(1.3f, k * .7f), pt(1.05f, k * .7f))
            else { val tip = pt(1.95f, k * spread); pts += listOf(mcp, mix(mcp, tip, .45f), mix(mcp, tip, .75f), tip) }
        }
        return HandFrame(ms, pts)
    }

    // n frames, one every stepMs from startMs. at(i) gives the wrist's offset from (cx, cy) in hand sizes.
    private fun clip(n: Int, stepMs: Long = 100, startMs: Long = 0, cx: Float = .5f, cy: Float = .5f, size: Float = 0.1f, angle: Float = 90f, spread: Float = 1.4f,
                     curled: Boolean = false, side: Int = 1, at: (Int) -> Pair<Float, Float> = { 0f to 0f }): List<HandFrame> =
        (0 until n).map { i -> val (dx, dy) = at(i); hand(cx + dx * size, cy + dy * size, startMs + i * stepMs, size, angle, spread, curled, side) }

    // Side to side between -peak/2 and +peak/2, one swing every perSwing frames.
    private fun swing(i: Int, perSwing: Int, peak: Float = 1.5f): Float { val p = i % (2 * perSwing); return ((if (p <= perSwing) p else 2 * perSwing - p).toFloat() / perSwing - .5f) * peak }
    private fun wave(n: Int = 12, stepMs: Long = 100, perSwing: Int = 3, startMs: Long = 0, size: Float = 0.1f, side: Int = 1) =
        clip(n, stepMs, startMs, size = size, side = side) { swing(it, perSwing) to 0f }
    private fun salute(n: Int = 8, angle: Float = 30f, side: Int = 1, cy: Float = .45f, spread: Float = .5f, at: (Int) -> Pair<Float, Float> = { 0f to 0f }) =
        clip(n, cy = cy, angle = angle, spread = spread, side = side, at = at)

    private fun fires(frames: List<HandFrame?>, faceTopY: Float? = null, rules: GestureRules = GestureRules()) = frames.mapNotNull { rules.onFrame(it, faceTopY) }
    private val WAVE = listOf(GestureKind.WAVE)
    private val SALUTE = listOf(GestureKind.SALUTE)
    private val NONE = emptyList<GestureKind>()

    // ---- helpers ----
    @Test fun handSizeIsWristToMiddleKnuckle() { assertEquals(0.1f, handSize(hand(.5f, .5f)), 0.002f) }
    @Test fun straightFingersAreExtendedAndCurledOnesAreNot() { assertTrue(fingersExtended(hand(.5f, .5f))); assertFalse(fingersExtended(hand(.5f, .5f, curled = true))) }
    @Test fun openPalmNeedsFingersUp() { assertTrue(isOpenPalm(hand(.5f, .5f))); assertFalse(isOpenPalm(hand(.5f, .5f, angle = 10f))); assertFalse(isOpenPalm(hand(.5f, .5f, curled = true))) }
    @Test fun flatHandNeedsFingersTogether() { assertTrue(isFlatHand(hand(.5f, .5f, spread = .5f))); assertFalse(isFlatHand(hand(.5f, .5f, spread = 1.4f))); assertFalse(isFlatHand(hand(.5f, .5f, spread = .5f, curled = true))) }

    // ---- a wave fires ----
    @Test fun waveRightHand() { assertEquals(WAVE, fires(wave())) }
    @Test fun waveLeftHand() { assertEquals(WAVE, fires(wave(side = -1))) }
    @Test fun waveSmallFarHand() { assertEquals(WAVE, fires(wave(size = 0.04f))) }
    @Test fun waveFastAt10Fps() { assertEquals(WAVE, fires(wave(stepMs = 100, perSwing = 2))) }
    @Test fun waveAfterAClosedHand() { assertEquals(WAVE, fires(listOf(hand(.5f, .5f, curled = true)) + wave(startMs = 100))) } // a fist, then a full wave in the same window
    @Test fun waveSlowerAt6Fps() { assertEquals(WAVE, fires(wave(n = 9, stepMs = 167, perSwing = 2))) }

    @Test fun waveFromTheWristWithTheWristStill() { assertEquals(WAVE, fires(clip(12) { 0f to 0f }.mapIndexed { i, f -> hand(.5f, .5f, f.ms, angle = 90f + 2 * 25f * swing(i, 3, 1f)) })) } // the hand swings 65-115 degrees
    @Test fun waveWithTwoBlurredFrames() { assertEquals(WAVE, fires(wave(n = 14).mapIndexed { i, f -> if (i == 4 || i == 9) hand(f.pts[0].x, f.pts[0].y, f.ms, curled = true) else f })) }
    @Test fun clipJsonShape() { val j = clipJson(wave(n = 2), 0.3f, GestureKind.WAVE); assertTrue(j.startsWith("{\"brow\":0.300,\"fired\":\"wave\",\"frames\":[[0,")); assertEquals(2 * 43, j.substringAfter("frames\":").count { it == ',' } + 1) }

    // ---- a salute fires ----
    @Test fun saluteRightHand() { assertEquals(SALUTE, fires(salute())) }
    @Test fun saluteLeftHand() { assertEquals(SALUTE, fires(salute(side = -1))) }
    @Test fun saluteAt60Degrees() { assertEquals(SALUTE, fires(salute(angle = 60f))) }
    @Test fun saluteAt30DegreesLeftHand() { assertEquals(SALUTE, fires(salute(angle = 30f, side = -1, n = 6))) } // 6 frames = held exactly 500 ms
    @Test fun aHeldSaluteFiresOnceUntilTheHandLeaves() { // 11-22 12:38: 9 salutes 4 s apart from one still hand
        val r = GestureRules(); val held = salute(n = 100)
        assertEquals(1, held.mapNotNull { r.onFrame(it, null) }.size)
        r.onFrame(null, null)
        assertEquals(1, salute(n = 8).map { HandFrame(it.ms + 20_000, it.pts) }.mapNotNull { r.onFrame(it, null) }.size)
    }
    @Test fun saluteAtHisBrow() { val s = salute(); assertEquals(SALUTE, fires(s, faceTopY = s[0].pts.minOf { it.y } + 0.05f)) }

    // ---- near misses: nothing fires ----
    @Test fun typingDoesNotFire() { assertEquals(NONE, fires(clip(20, cy = .85f, curled = true) { (if (it % 2 == 0) .2f else -.2f) to 0f })) }
    @Test fun holdingACupUpDoesNotFire() { assertEquals(NONE, fires(clip(20, cy = .4f, curled = true))) }
    @Test fun scratchingTheHeadDoesNotFire() { assertEquals(NONE, fires(clip(20, cy = .3f, curled = true) { swing(it, 3) to swing(it, 2) })) }
    @Test fun rubbingTheFaceDoesNotFire() { assertEquals(NONE, fires(clip(20, cy = .5f) { swing(it, 3) to swing(it + 1, 3, 1.6f) })) } // an open palm, side to side as well: only the up-and-down range stops it
    @Test fun handOnTheCheekDoesNotFire() { assertEquals(NONE, fires(clip(20, cy = .75f, spread = .6f))) }
    @Test fun oneSwingOnlyDoesNotFire() { assertEquals(NONE, fires(clip(14) { swing(minOf(it, 6), 3) to 0f })) } // right, back, then still
    @Test fun raisedOpenPalmHeldStillDoesNotFire() { assertEquals(NONE, fires(salute(n = 20, angle = 90f, cy = .4f))) } // fingers together, straight up
    @Test fun flatHandMovingFastDoesNotFire() { assertEquals(NONE, fires(salute(n = 10) { (it * .5f - 2.5f) to 0f })) }
    @Test fun flatHandLowInTheFrameDoesNotFire() { assertEquals(NONE, fires(salute(n = 20, cy = .9f))) }
    @Test fun spreadFingersAtBrowLevelHeldStillDoNotFire() { assertEquals(NONE, fires(salute(n = 20, angle = 45f, spread = 1.4f))) }
    @Test fun smallSwingsDoNotFire() { assertEquals(NONE, fires(clip(14) { swing(it, 3, .4f) to 0f })) }
    @Test fun saluteHeldTooShortDoesNotFire() { assertEquals(NONE, fires(salute(n = 4) + listOf<HandFrame?>(null))) } // 300 ms, then the hand is gone
    @Test fun flatHandPointingDownDoesNotFire() { assertEquals(NONE, fires(salute(n = 20, angle = -30f, cy = .2f))) }
    @Test fun saluteAwayFromHisBrowDoesNotFire() { val s = salute(n = 20); assertEquals(NONE, fires(s, faceTopY = s[0].pts.minOf { it.y } + 0.3f)) }

    // ---- cool-down and reset ----
    @Test fun twoWaves2sApartFireOnce() { assertEquals(WAVE, fires(wave() + listOf<HandFrame?>(null) + wave(startMs = 2000))) }
    @Test fun twoWaves5sApartFireTwice() { assertEquals(WAVE + WAVE, fires(wave() + listOf<HandFrame?>(null) + wave(startMs = 5000))) }
    @Test fun aSaluteInTheCoolDownAfterAWaveDoesNotFire() { assertEquals(WAVE, fires(wave() + listOf<HandFrame?>(null) + salute().map { it.copy(ms = it.ms + 2000) })) }
    @Test fun aNullFrameMidWaveResets() {
        val w = wave(n = 9) // fires on its 9th frame when nothing is lost
        assertEquals(WAVE, fires(w))
        assertEquals(NONE, fires(w.take(5) + listOf<HandFrame?>(null) + w.drop(5)))
    }
}
