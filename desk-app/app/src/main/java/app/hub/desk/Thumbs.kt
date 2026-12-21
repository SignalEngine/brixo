package app.hub.desk

import kotlin.math.hypot

// Thumbs up: "play again" on a game's result. The 4 fingers curled (Rps.kt's fingerStates: none out, at least 3 clearly in) and the thumb
// out and pointing up: its tip above its middle joint, above its base, and at least UP hand sizes above the index knuckle (y grows downwards).
fun isThumbUp(f: HandFrame): Boolean {
    if (f.pts.size < 21) return false
    val hs = handSize(f); if (hs <= 0f) return false
    val s = fingerStates(f)
    if (s.any { it == 1 } || s.count { it == -1 } < 3) return false
    val tip = f.pts[4]; val ip = f.pts[3]; val mcp = f.pts[2]; val idx = f.pts[5]
    if (!(tip.y < ip.y && ip.y < mcp.y)) return false
    if (idx.y - tip.y < UP * hs) return false
    return hypot(tip.x - mcp.x, tip.y - mcp.y) >= OUT * hs // a thumb tucked against the fist is short
}
private const val UP = 0.5f
private const val OUT = 0.55f

// A thumbs up held HOLD_MS on at least MIN_FRAMES frames, with no more than MISSES frames in a row without it and no gap over GAP_MS.
// true once, on the frame that completes the hold; then it starts again.
class ThumbUpHold {
    private var from = -1L; private var lastAt = -1L; private var good = 0; private var misses = 0
    fun reset() { from = -1L; lastAt = -1L; good = 0; misses = 0 }
    fun onFrame(hands: List<HandFrame>, now: Long): Boolean {
        if (lastAt >= 0 && now - lastAt > GAP_MS) reset()
        lastAt = now
        if (hands.none { isThumbUp(it) }) { if (from >= 0 && ++misses > MISSES) { reset(); lastAt = now }; return false }
        if (from < 0) from = now
        misses = 0; good++
        if (now - from >= HOLD_MS && good >= MIN_FRAMES) { reset(); return true }
        return false
    }
    companion object { const val HOLD_MS = 600L; private const val MIN_FRAMES = 5; private const val MISSES = 2; private const val GAP_MS = 300L }
}
