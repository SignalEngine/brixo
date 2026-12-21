package app.hub.desk

// Hands for the focus break tests: fists with the thumb put where the test wants it. Built on TttHands.kt.
// A fist whose knuckles' middle is at (kx, ky), leaning deg degrees clockwise from straight up.
internal fun fFist(kx: Float, ky: Float, deg: Float = 0f, size: Float = .1f, side: Int = 1, out: List<Boolean> = T_FIST): HandFrame {
    val h = tAim(0f, 0f, deg, out, size, side); val k = knuckles(h)
    return HandFrame(0, h.pts.map { Pt(it.x + kx - k.x, it.y + ky - k.y) })
}
// The same hand with its thumb tip (dx, dy) hand sizes from the knuckles (picture axes; up is negative y). Points 1-4 run from the wrist to the tip.
internal fun fThumb(f: HandFrame, dx: Float, dy: Float): HandFrame {
    val k = knuckles(f); val s = fistSize(f); val w = f.pts[0]
    val tip = Pt(k.x + dx * s, k.y + dy * s)
    return f.copy(pts = f.pts.mapIndexed { i, p -> if (i in 1..4) Pt(w.x + (tip.x - w.x) * i / 4f, w.y + (tip.y - w.y) * i / 4f) else p })
}
// 0, up to 1, back to 0, over `period` frames (period is even).
internal fun fTri(i: Int, period: Int): Float { val h = period / 2; val k = ((i % period) + period) % period; return if (k <= h) k.toFloat() / h else (period - k).toFloat() / h }
// Frame i of two fists side by side with both thumbs wiggling (the right thumb half a cycle behind). gap: knuckles to knuckles in hand
// sizes. lean: each fist leans this many degrees towards the other. amp: how far each thumb tip swings (hand sizes). across: the swing is
// sideways, else up and down. rest: the thumbs rest this far above the knuckles. The left fist of the picture is first.
internal fun fPair(i: Int, gap: Float = 1f, size: Float = .1f, lean: Float = 0f, sideL: Int = 1, sideR: Int = -1, amp: Float = .4f, period: Int = 4, across: Boolean = false, rest: Float = .6f, cx: Float = .5f, cy: Float = .6f, out: List<Boolean> = T_FIST): List<HandFrame> {
    fun one(kx: Float, deg: Float, side: Int, phase: Int): HandFrame {
        val w = amp * fTri(i + phase, period)
        return fThumb(fFist(kx, cy, deg, size, side, out), if (across) w else 0f, if (across) -rest else -rest - w)
    }
    return listOf(one(cx - gap * size / 2, lean, sideL, 0), one(cx + gap * size / 2, -lean, sideR, period / 2))
}
