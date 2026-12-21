package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin
import kotlin.random.Random

// The RpsTest hand: each finger out or curled (index, middle, ring, pinky). unsure: the not-out fingers are half open.
private fun hand(out: List<Boolean>, wx: Float = .5f, wy: Float = .5f, ms: Long = 0, size: Float = 0.1f, angle: Float = 90f, side: Int = 1, unsure: Boolean = false): HandFrame {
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
private val ROCK = listOf(false, false, false, false); private val PAPER = listOf(true, true, true, true); private val SCISSORS = listOf(true, true, false, false)
private fun fingers(s: Shape) = when (s) { Shape.ROCK -> ROCK; Shape.PAPER -> PAPER; Shape.SCISSORS -> SCISSORS }
private fun winsOver(s: Shape) = Shape.values().first { beats(it, s) }
private fun losesTo(s: Shape) = Shape.values().first { beats(s, it) }
private fun picks(seed: Int = 7, n: Int = 10) = Random(seed).let { r -> List(n) { Shape.values()[r.nextInt(3)] } }
private fun String.state() = Regex("\"state\":\"(\\w+)\"").find(this)!!.groupValues[1]
private fun String.at() = Regex("\"at\":(\\d+)").find(this)!!.groupValues[1].toLong()
private fun String.pick() = Regex("\"pick\":\"(\\w+)\"").find(this)?.groupValues?.get(1)?.let { Shape.valueOf(it.uppercase()) }

// One frame every 50 ms. events: every picture the game sent, in order.
private class Rig(seed: Int = 7) {
    val events = mutableListOf<String>(); val clips = mutableListOf<Pair<Int, String>>()
    val g = RpsGame(Random(seed), { f, label -> clips += f.size to label }) { events += it }
    var now = 0L
    private var beat = 0
    var base = .4f
    fun feed(f: HandFrame?, allowed: Boolean = true) { g.onFrame(f?.copy(ms = now), now, allowed); now += 50 }
    fun take() = events.toList().also { events.clear() }
    fun pumpFrame(allowed: Boolean = true) = feed(hand(ROCK, wy = base + .1f * listOf(0f, 1f, 2f, 1f)[beat++ % 4]), allowed)
    // A fist pumping (one pump every 200 ms) until an event of this state (and this n) comes. The event, or null after max frames.
    fun pumpTo(state: String, n: Int? = null, max: Int = 200): String? {
        repeat(max) { val seen = events.size; pumpFrame(); events.drop(seen).firstOrNull { it.state() == state && (n == null || it.contains("\"n\":$n,")) }?.let { return it } }
        return null
    }
    fun pump3() = pumpTo("count", 3)!!
    fun pumps(ms: Long) = repeat((ms / 50).toInt()) { pumpFrame() }
    fun hold(ms: Long, out: List<Boolean> = ROCK, unsure: Boolean = false) = repeat((ms / 50).toInt()) { feed(hand(out, unsure = unsure)) }
    fun idle(ms: Long) = repeat((ms / 50).toInt()) { feed(null) }
    // His throw, held until the game has read it: the reveal or again event. null = a half-open hand nobody can read.
    fun throwIt(s: Shape?): String {
        repeat(60) { val seen = events.size; feed(if (s == null) hand(ROCK, unsure = true) else hand(fingers(s))); events.drop(seen).firstOrNull { it.state() == "reveal" || it.state() == "again" }?.let { return it } }
        error("no reveal or again: $events")
    }
    // One round: 3 pumps, then the throw chosen from Jarvis's pick.
    fun round(choose: (Shape) -> Shape?) = throwIt(choose(pump3().pick()!!))
    fun voice(): Rig { g.start("voice", now); return this }
    fun menu(): Rig { g.start("menu", now); return this }
    fun toMatch(): Rig { voice(); round(::winsOver); round(::winsOver); hold(RpsGame.REVEAL_MS); return this }
}

class RpsGameTest {
    @Test fun aMenuPickStartsAGameAndThePickIsFixedBeforeShoot() {
        val r = Rig().menu(); val ready = r.take().single()
        assertTrue(ready, ready.startsWith("""{"game":"rps","state":"ready","round":1,"james":0,"jarvis":0,"n":0,"by":"menu","at":"""))
        // the 3 start pumps are not round 1's count: round 1 counts from pump 1, and the pumps are live at once
        val count3 = r.pump3()
        val counts = r.take()
        assertEquals(listOf("count", "count", "count"), counts.map { it.state() })
        assertTrue(counts[0], counts[0].contains("\"n\":1,") && counts[0].at() - ready.at() <= 300)
        assertTrue(counts.take(2).none { it.contains("pick") })
        assertTrue(count3, count3.startsWith("""{"game":"rps","state":"count","round":1,"james":0,"jarvis":0,"n":3,"pick":"${picks()[0].name.lowercase()}","at":"""))
        r.hold(800)
        val shoot = r.take().first()
        assertEquals("shoot", shoot.state())
        assertEquals(picks()[0], shoot.pick())
        assertTrue(shoot, shoot.at() - count3.at() in 350..750)
    }

    @Test fun thePickNeverDependsOnHisThrow() {
        val got = listOf(Shape.ROCK, Shape.PAPER).map { his ->
            val r = Rig().voice()
            repeat(3) { r.round { his } }
            r.events.filter { it.state() == "shoot" }.take(3).map { it.pick() }
        }
        assertEquals(got[0], got[1])
        assertEquals(picks().take(3), got[0])
    }

    @Test fun thePickIsNeverSentBeforeTheThirdPump() {
        val r = Rig().voice()
        repeat(3) { r.round { null } }
        r.round(::winsOver)
        assertTrue(r.events.filter { it.contains("pick") }.all { e -> e.state() in listOf("shoot", "reveal", "again") || (e.state() == "count" && e.contains("\"n\":3,")) })
    }

    @Test fun hisThrowIsReadByMajorityAndLogged() {
        val r = Rig().voice()
        r.pump3(); r.hold(400); assertEquals("shoot", r.take().last().state())
        r.hold(100) // with the one above: 3 frames of fist inside the 200 ms skip
        val frames = List(4) { hand(SCISSORS) } + hand(ROCK, unsure = true) + List(3) { hand(SCISSORS) } + hand(ROCK) + hand(ROCK, unsure = true) + List(2) { hand(SCISSORS) }
        frames.forEach { r.feed(it) }
        r.hold(100)
        val reveal = r.take().single()
        assertEquals("reveal", reveal.state())
        assertTrue(reveal, reveal.contains("\"his\":\"scissors\"") && reveal.contains("\"votes\":[1,0,9,2],\"window\":1"))
        assertEquals(listOf("count", "rps"), r.clips.map { it.second }); assertEquals(12, r.clips.last().first)
    }

    @Test fun anUnclearThrowGetsASecondLook() {
        val r = Rig().voice()
        r.pump3(); r.hold(400); val shoot = r.take().last()
        while (r.now <= shoot.at() + 800) r.feed(hand(ROCK, unsure = true))
        r.hold(700, PAPER)
        val reveal = r.take().single()
        assertTrue(reveal, reveal.contains("\"his\":\"paper\"") && reveal.contains("\"window\":2"))
    }

    @Test fun twiceUnclearIsAgainThenTheSameRound() {
        val r = Rig().voice()
        val again = r.round { null }
        assertTrue(again, again.contains("\"state\":\"again\",\"round\":1,\"james\":0,\"jarvis\":0,\"n\":1,"))
        assertFalse(again.contains("\"low\""))
        r.take()
        r.hold(1950); assertEquals(emptyList<String>(), r.take()) // "Didn't catch that" holds 2 s
        r.hold(100)
        val ready = r.take().single()
        assertTrue(ready, ready.startsWith("""{"game":"rps","state":"ready","round":1,"james":0,"jarvis":0,"n":0,"at":"""))
        // a second miss in a row says so (n 2); a read throw clears it
        assertTrue(r.round { null }.contains("\"n\":2,"))
        r.round(::winsOver)
        assertTrue(r.round { null }.contains("\"state\":\"again\",\"round\":2,\"james\":1,\"jarvis\":0,\"n\":1,"))
    }

    @Test fun pumpsDuringDidntCatchThatAlreadyCount() {
        val r = Rig().voice()
        r.round { null }; r.take()
        val count3 = r.pump3()
        assertEquals(listOf("count", "count", "count"), r.take().map { it.state() }) // no ready picture in between, no 2 s wait
        assertEquals(picks()[1], count3.pick()) // a new pick for the replayed round
    }

    @Test fun firstToTwoWinsADrawIsReplayedThenMatchThenOff() {
        val r = Rig().voice()
        val draw = r.round { it }
        assertTrue(draw, draw.contains("\"state\":\"reveal\",\"round\":1,\"james\":0,\"jarvis\":0,") && draw.contains("\"winner\":\"draw\""))
        r.take(); r.hold(RpsGame.REVEAL_MS)
        assertTrue(r.take().single().startsWith("""{"game":"rps","state":"ready","round":2,"james":0,"jarvis":0,"n":0,"at":"""))
        assertTrue(r.round(::winsOver).contains("\"round\":2,\"james\":1,\"jarvis\":0,"))
        assertTrue(r.round(::winsOver).contains("\"round\":3,\"james\":2,\"jarvis\":0,"))
        r.take(); r.hold(RpsGame.REVEAL_MS)
        val match = r.take().single()
        assertTrue(match, match.startsWith("""{"game":"rps","state":"match","round":3,"james":2,"jarvis":0,"n":0,"winner":"james","at":"""))
        r.hold(RpsGame.MATCH_MS - 100); assertEquals(emptyList<String>(), r.take()); assertTrue(r.g.on)
        r.hold(100)
        val off = r.take().single()
        assertTrue(off, off.contains("\"state\":\"off\"") && off.contains("\"why\":\"done\""))
        assertFalse(r.g.on)
    }

    @Test fun jarvisCanWinToo() {
        val r = Rig().voice()
        r.round(::losesTo); r.round(::losesTo); r.take(); r.hold(RpsGame.REVEAL_MS)
        val match = r.take().single()
        assertTrue(match, match.contains("\"state\":\"match\"") && match.contains("\"james\":0,\"jarvis\":2,") && match.contains("\"winner\":\"jarvis\""))
    }

    @Test fun threePumpsStartARematchDuringTheMatchPictureOnly() {
        // during the match picture: straight to the ready picture of a new game, no start dots
        val r = Rig().toMatch(); r.take()
        r.pumpTo("ready")
        val during = r.take()
        assertEquals(listOf("ready"), during.map { it.state() })
        assertTrue(during[0], during[0].startsWith("""{"game":"rps","state":"ready","round":1,"james":0,"jarvis":0,"n":0,"by":"pumps","at":"""))
        assertTrue(r.round(::winsOver).contains("\"round\":1,\"james\":1,\"jarvis\":0,"))
        val a = Rig().toMatch(); a.hold(RpsGame.MATCH_MS); a.take(); a.pumps(3000); assertEquals(emptyList<String>(), a.take()); assertFalse(a.g.on)
    }

    @Test fun aVoiceStartShowsReadyThenCountsHisPumps() {
        val r = Rig().voice()
        assertEquals(listOf("""{"game":"rps","state":"ready","round":1,"james":0,"jarvis":0,"n":0,"by":"voice","at":0}"""), r.take())
        r.pump3()
        val counts = r.take()
        assertEquals(listOf(1, 2, 3), counts.map { Regex("\"n\":(\\d)").find(it)!!.groupValues[1].toInt() })
        assertTrue(counts.take(2).none { it.contains("pick") })
        assertEquals(picks()[0], counts[2].pick())
    }

    @Test fun aStalledCountDropsBackToReady() {
        val r = Rig().voice(); r.take()
        r.pumpTo("count", 1); r.hold(2700)
        val got = r.take()
        assertEquals(listOf("count", "ready"), got.map { it.state() })
        assertTrue(got[1], got[1].contains("\"n\":0,"))
        assertTrue(got[1], got[1].contains("\"drop\":\"gap\",\"dn\":[1,") && !got[1].contains("\"low\""))
        assertEquals("drop", r.clips.last().second)
        r.pump3() // the pumps are live at once
    }

    @Test fun aHandLostMidCountDoesNotDropIt() {
        val r = Rig().voice(); r.take()
        r.pumpTo("count", 1); r.idle(600); r.pump3()
        assertTrue(r.take().none { it.state() == "ready" })
    }

    @Test fun oneUnseenPumpDoesNotDropTheCount() {
        val r = Rig().voice(); r.take()
        r.pumpTo("count", 1); r.hold(2000); r.pump3()
        assertTrue(r.take().none { it.state() == "ready" })
    }

    @Test fun aCountDroppedWithTheFistBelowThePictureSaysLow() {
        val r = Rig().voice(); r.take()
        r.base = .85f
        r.pumpTo("count", 1); r.pumpFrame(); r.hold(2700)
        val last = r.take().last()
        assertTrue(last, last.state() == "ready" && last.contains("\"drop\":\"gap\"") && last.contains("\"low\":true"))
    }

    @Test fun anUnreadThrowWithNoHandInViewSaysLow() {
        val r = Rig().voice(); r.pump3(); r.take()
        var again: String? = null
        repeat(80) { if (again == null) { r.feed(null); again = r.take().firstOrNull { it.state() == "again" } } }
        assertTrue(again, again!!.contains("\"votes\":[0,0,0,0]") && again!!.contains("\"low\":true"))
    }

    @Test fun aCountThatReachesThreeSendsItsFrames() {
        val r = Rig().voice(); r.pump3()
        assertEquals("count", r.clips.single().second); assertTrue(r.clips.single().first >= 3)
    }

    @Test fun handGoneCancelsFiveSecondsAfterAPumpStartEightAfterAVoiceStart() {
        val v = Rig().voice(); v.take()
        v.idle(8000); assertEquals(emptyList<String>(), v.take())
        v.idle(50)
        val cancelled = v.take().single()
        assertTrue(cancelled, cancelled.contains("\"state\":\"cancelled\"") && cancelled.contains("\"why\":\"hand\""))
        assertTrue(v.g.on) // "Game stopped" holds 2.5 s
        v.idle(2500)
        assertTrue(v.take().single().contains("\"state\":\"off\""))
        assertFalse(v.g.on)
        v.pumps(2900); assertEquals(emptyList<String>(), v.take()) // a cancel keeps the 3 s start gap

        val p = Rig().toMatch(); p.take(); p.pumpTo("ready"); p.take()
        p.idle(4950); assertEquals(emptyList<String>(), p.take())
        p.idle(50)
        assertTrue(p.take().single().contains("\"why\":\"hand\""))
        val m = Rig().menu(); m.take(); m.idle(8000); assertEquals(emptyList<String>(), m.take())
    }

    @Test fun noPumpForTwentySecondsCancels() {
        val r = Rig().voice(); r.take()
        r.hold(20_000); assertEquals(emptyList<String>(), r.take())
        r.hold(50)
        assertTrue(r.take().single().contains("\"why\":\"idle\""))
    }

    @Test fun notAllowedNoStartAndARunningGameGoesOff() {
        val r = Rig()
        repeat(40) { r.pumpFrame(allowed = false) }
        assertEquals(emptyList<String>(), r.take())
        r.voice(); r.take()
        r.feed(hand(ROCK), allowed = false)
        val off = r.take().single()
        assertTrue(off, off.contains("\"state\":\"off\"") && off.contains("\"why\":\"busy\""))
        assertFalse(r.g.on)
    }

    @Test fun pumpsFromIdleStartNothing() {
        val r = Rig(); r.pumps(5000); assertEquals(emptyList<String>(), r.take()); assertFalse(r.g.on)
        r.voice(); r.g.stop("tap", r.now); r.take(); r.pumps(5000); assertEquals(emptyList<String>(), r.take())
    }

    @Test fun aSecondStartIsIgnoredAndFailCancels() {
        val r = Rig().voice(); r.g.start("voice", r.now)
        assertEquals(listOf("ready"), r.take().map { it.state() })
        r.g.fail(r.now); r.g.fail(r.now + 50) // the hand model is gone: every frame fails
        val cancelled = r.take().single()
        assertTrue(cancelled, cancelled.contains("\"state\":\"cancelled\"") && cancelled.contains("\"why\":\"camera\""))
        r.g.fail(r.now + 2500) // with no hand model the frames still end the "Game stopped" picture
        assertTrue(r.take().single().contains("\"state\":\"off\""))
        assertFalse(r.g.on)
    }

    @Test fun currentPictureIsTheLastSentEventWhileAGameIsOn() {
        val r = Rig(); assertNull(r.g.currentPicture()); r.voice(); assertEquals(r.events.last(), r.g.currentPicture()); r.pump3(); assertEquals(r.events.last(), r.g.currentPicture()); r.g.stop("tap", r.now); assertNull(r.g.currentPicture())
    }
}
