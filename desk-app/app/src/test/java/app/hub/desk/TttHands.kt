package app.hub.desk

import kotlin.math.cos
import kotlin.math.sin

// Hands for the noughts and crosses tests. tHand is the RpsTest hand: each finger out or curled (index, middle, ring, pinky).
internal fun tHand(out: List<Boolean>, wx: Float = .5f, wy: Float = .5f, ms: Long = 0, size: Float = 0.1f, angle: Float = 90f, side: Int = 1, unsure: Boolean = false): HandFrame {
    val a = Math.toRadians(angle.toDouble())
    val ux = side * cos(a).toFloat(); val uy = -sin(a).toFloat()
    val vx = side * -uy; val vy = side * ux
    fun pt(along: Float, across: Float) = Pt(wx + size * (along * ux + across * vx), wy + size * (along * uy + across * vy))
    fun mix(p: Pt, q: Pt, t: Float) = Pt(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t)
    val pts = mutableListOf(pt(0f, 0f), pt(.25f, -.35f), pt(.5f, -.6f), pt(.75f, -.75f), pt(.95f, -.85f))
    listOf(-.45f, -.1f, .2f, .55f).forEachIndexed { i, k ->
        val mcp = pt(1f, k * .7f)
        if (out[i]) { val tip = pt(1.95f, k * 1.2f); pts += listOf(mcp, mix(mcp, tip, .45f), mix(mcp, tip, .75f), tip) }
        else pts += listOf(mcp, pt(1.4f, k * .7f), pt(1.3f, k * .7f), pt(if (unsure) 1.5f else 1.05f, k * .7f))
    }
    return HandFrame(ms, pts)
}
internal val T_FIST = listOf(false, false, false, false)
internal val T_FLAT = listOf(true, true, true, true)
internal val T_POINT = listOf(true, false, false, false)

// A hand with its wrist at (wx, wy), pointing deg degrees clockwise from straight up in the picture (negative = leaning left). side: the thumb's side.
internal fun tAim(wx: Float, wy: Float, deg: Float, out: List<Boolean> = T_FIST, size: Float = .1f, side: Int = 1, ms: Long = 0) =
    tHand(out, wx, wy, ms, size, angle = 90f - side * deg, side = side)

// Crossed forearms: the two forearm lines cross at (cx, cy); each wrist is `behind` hand sizes past the crossing; the hands lean `half`
// degrees each side of the X's own axis, which leans `tilt` degrees. The left hand of the picture is first.
internal fun tCrossed(half: Float = 40f, behind: Float = 1.1f, tilt: Float = 0f, size: Float = .1f, sideL: Int = 1, sideR: Int = -1, out: List<Boolean> = T_FIST, cx: Float = .6f, cy: Float = .6f): List<HandFrame> {
    fun one(deg: Float, side: Int): HandFrame { val a = Math.toRadians(deg.toDouble()); return tAim(cx + behind * size * sin(a).toFloat(), cy - behind * size * cos(a).toFloat(), deg, out, size, side) }
    return listOf(one(tilt - half, sideL), one(tilt + half, sideR))
}
