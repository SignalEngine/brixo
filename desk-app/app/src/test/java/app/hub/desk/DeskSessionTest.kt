package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeskSessionTest {
    // Everything the session asks of the outside world, in order. A state is logged with what the face would get.
    private class Fake : SessionIo {
        val log = mutableListOf<String>()
        lateinit var s: DeskSession
        var timer: Long? = null
        override fun open() { log += "open" }
        override fun send(json: String) { log += "send $json" }
        override fun close() { log += "close" }
        override fun setState(s: String) {
            log += "state $s" + (if (this.s.muted) " muted" else "") + (if (this.s.quiet) " quiet" else "") + (this.s.heard?.let { " heard=$it" } ?: "") + (this.s.ask?.let { " ask=$it" } ?: "")
        }
        override fun detector(on: Boolean) { log += "detector $on" }
        override fun chime() { log += "chime" }
        override fun listen() { log += "listen" }
        override fun startTimer(ms: Long) { timer = ms; log += "timer $ms" }
        override fun face(event: String, json: String) { log += "face $event $json" }
        override fun timer(seconds: Int) { log += "timer-set $seconds" }
        override fun look(turn: Int) { log += "look $turn" }
        var cut: Cut? = Cut(1, 2.5)
        override fun cutVoice(): Cut? { log += "cut"; return cut }
        val watch = mutableListOf<Boolean>() // wakeWatch calls; kept out of log, so the older tests' exact lists stand
        override fun wakeWatch(on: Boolean) { watch += on }
        var naming = false
        override fun sayingName(): Boolean = naming
        override fun beep() { log += "beep" }
        override fun quiet(on: Boolean) { log += "quiet $on" }
        override fun game(name: String) { log += "game $name" }
        var alarm = false // a timer alarm is sounding: it has another round to come
        override fun silenceRing() { if (alarm) { alarm = false; log += "silence-ring" } }
        fun round() { if (alarm) s.onRing() } // WakeService's alarmRound / cookRound: each one opens a talk
        fun take(): List<String> = log.toList().also { log.clear() }
        fun count(line: String) = log.count { it == line }
    }

    private fun rig(): Fake = Fake().also { it.s = DeskSession(it) }

    // ---- the Menu button or the back gesture during a talk ----

    @Test fun `undock ends a ring talk but leaves the ring and the detector alone, and does nothing while idle`() {
        val f = rig(); f.alarm = true; f.round(); f.s.onSocketOpen(); f.take()
        f.s.onUndock()
        val log = f.take()
        assertTrue(log.toString(), log.contains(end("undock")))
        assertFalse(log.toString(), log.contains("silence-ring")); assertFalse(log.toString(), log.contains("detector true"))
        assertTrue(f.alarm); assertTrue(f.s.idle)
        val w = rig(); w.s.onUndock(); assertEquals(emptyList<String>(), w.take())
    }

    // As MainActivity.gameOk: the menu may run only while Jarvis is waiting and not muted.
    private fun Fake.gameAllowed() = s.state == "waiting" && !s.muted

    @Test fun `a back menu during listening stays open once the talk ends`() {
        val f = rig().liveShown(); assertEquals("listening", f.s.state)
        val events = mutableListOf<String>(); val menu = GameMenu(emit = { events += it })
        // the order Bridge.toMenu uses: the talk ends, then the menu starts
        f.s.onMenuBack(); menu.start("back", 100, true)
        for (t in 133L..2000L step 33) menu.onFrame(emptyList(), t, f.gameAllowed(), null, true)
        assertTrue(menu.on); assertTrue(events.toString(), events.none { it.contains(""""why":"busy"""") })
        // and why the order matters: with the talk still on, the next frame closes it
        val g = rig().liveShown(); val other = GameMenu(emit = {})
        other.start("back", 100, true); other.onFrame(emptyList(), 133, g.gameAllowed(), null, true); assertFalse(other.on)
    }

    @Test fun `menu ends a talk as the mute path does, and listens for the wake word again`() {
        for (s in listOf("listening", "thinking", "speaking")) {
            val f = rig().live(); if (s != "listening") f.s.onServer(msg("state", "state" to s)); f.take()
            f.s.onMenuBack()
            assertEquals(s, listOf(end("menu"), "close", "state waiting", "detector true"), f.take())
            assertTrue(f.s.idle)
            f.s.onServer(msg("state", "state" to "speaking")); f.s.onPlaybackDrained(1); f.s.onTimer() // late news from the ended talk
            assertEquals(s, "waiting", f.s.state)
        }
    }

    @Test fun `menu while the socket is still opening closes it with nothing to tell Hub`() {
        val f = rig(); f.s.onWake(); f.take()
        f.s.onMenuBack(); assertEquals(listOf("close", "state waiting", "detector true"), f.take()); assertTrue(f.s.idle)
        f.s.onSocketOpen(); assertEquals(emptyList<String>(), f.take())
    }

    @Test fun `menu while a timer rings stops the ring, opens the menu, and no round opens a new talk`() {
        for (duringRingTalk in listOf(true, false)) { // pressed while the round's talk is listening, or in the gap between rounds
            val f = rig(); f.alarm = true; f.round(); f.s.onSocketOpen()
            if (!duringRingTalk) { f.s.onServer(msg("ended")); assertTrue(f.s.idle) }
            f.take()
            val menu = GameMenu(emit = {})
            f.s.onMenuBack(); menu.start("back", 100, true)
            assertFalse("$duringRingTalk: the ring still sounds", f.alarm)
            assertEquals("$duringRingTalk", "silence-ring", f.take().first())
            f.round() // the next round's time comes
            assertEquals("$duringRingTalk", emptyList<String>(), f.take())
            for (t in 133L..2000L step 33) menu.onFrame(emptyList(), t, f.gameAllowed(), null, true)
            assertTrue("$duringRingTalk: the menu closed", menu.on)
        }
    }

    @Test fun `menu with no talk does nothing`() {
        val f = rig(); f.s.onMenuBack(); assertEquals(emptyList<String>(), f.take())
        val m = rig(); m.s.toggleMute(); m.take(); m.s.onMenuBack(); assertEquals(emptyList<String>(), m.take())
    }
    // ---- the Stop key on the face ----

    @Test fun `stop ends the talk in every state, cutting his voice first while he thinks or talks`() {
        for (s in listOf("listening", "thinking", "speaking")) {
            val f = rig().live(); if (s != "listening") f.s.onServer(msg("state", "state" to s)); f.take()
            f.s.onStopTap()
            val cut = if (s == "listening") emptyList() else listOf("cut")
            assertEquals(s, cut + listOf(end("button"), "close", "state waiting", "detector true"), f.take())
            assertTrue(f.s.idle)
        }
    }

    @Test fun `stop on a muted talk leaves the wake word off`() {
        val f = rig().live(); f.s.toggleMute(); assertTrue(f.s.idle); f.take() // mute has already ended the talk
        f.s.onStopTap(); assertEquals(emptyList<String>(), f.take()); assertTrue(f.s.muted)
    }

    @Test fun `stop silences a ringing timer, and with no talk and no ring sends nothing`() {
        val f = rig(); f.alarm = true; f.round(); f.s.onSocketOpen(); f.take()
        f.s.onStopTap()
        assertEquals(listOf("silence-ring", end("button"), "close", "state waiting", "detector true"), f.take())
        val w = rig(); w.s.onStopTap(); assertEquals(emptyList<String>(), w.take())
    }

    private val hold = """send {"type":"hold","auto":true}"""
    private fun end(why: String) = """send {"type":"end","why":"$why"}"""
    private val over = """send {"type":"hold","auto":true,"over":true}"""
    private fun Fake.live(): Fake { s.onWake(); s.onSocketOpen(); take(); return this }
    // A wake session is quiet until Hub hears or answers him; this takes it past that point (face and chime done, log cleared), heard still null.
    private fun Fake.liveShown(): Fake { live(); s.onServer(msg("state", "state" to "thinking")); s.onServer(msg("state", "state" to "listening")); take(); return this }
    private fun msg(type: String, vararg more: Pair<String, Any?>): Map<String, Any?> = mapOf("type" to type, *more)

    @Test fun `wake starts quietly and arms the 3 s open limit`() {
        val f = rig()
        f.s.onWake()
        assertEquals(listOf("detector false", "listen", "open", "timer 3000"), f.take())
    }

    @Test fun `first nonblank you message chimes and shows listening once`() {
        var now = 100L
        val fake = Fake().also { it.s = DeskSession(it, nowMs = { now }) }
        fake.s.onWake(); fake.take(); fake.s.onSocketOpen(); fake.take()
        fake.s.onServer(msg("you", "text" to "   ")); assertEquals(emptyList<String>(), fake.take())
        now = 145
        fake.s.onServer(msg("you", "text" to "hello"))
        assertEquals(listOf("send {\"type\":\"devices\",\"quietWake\":\"shown\",\"afterMs\":45}", "chime", "state listening heard=hello"), fake.take())
        fake.s.onServer(msg("state", "state" to "thinking"))
        assertEquals(listOf("state thinking heard=hello"), fake.take())
    }

    @Test fun `thinking shows the quiet wake once before transcript`() {
        val f = rig(); f.s.onWake(); f.take(); f.s.onSocketOpen(); f.take()
        f.s.onServer(msg("state", "state" to "listening")); assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("state", "state" to "thinking"))
        assertEquals(1, f.count("chime")); assertEquals(1, f.count("state thinking"))
        assertEquals(1, f.log.count { it.contains("quietWake\":\"shown") })
    }

    @Test fun `nothing while quiet closes immediately without a face`() {
        val f = Fake().also { it.s = DeskSession(it, nowMs = { 100L }) }; f.s.onWake(); f.take(); f.s.onSocketOpen(); f.take()
        f.s.onServer(msg("nothing"))
        assertEquals(listOf("send {\"type\":\"devices\",\"quietWake\":\"closed\",\"afterMs\":0}", "close", "state waiting", "detector true"), f.take())
        assertTrue(f.s.idle)
    }

    @Test fun `socket open sends one hands-free hold`() {
        val f = rig()
        f.s.onWake(); f.take()
        f.s.onSocketOpen()
        assertEquals(listOf(hold), f.take())
    }

    @Test fun `a ringing timer opens a session with no chime and a ring hold, so a shouted stop reaches Hub`() {
        val f = rig()
        f.s.onRing()
        assertEquals(listOf("detector false", "state listening", "open", "timer 3000"), f.take())
        f.s.onSocketOpen()
        assertEquals(listOf("send {\"type\":\"hold\",\"auto\":true,\"ring\":true}"), f.take())
        f.s.onServer(msg("show", "card" to "{}", "card.kind" to "timer", "card.seconds" to 0, "final" to true))
        assertEquals(true, "timer-set 0" in f.take())
    }

    @Test fun `a ring while muted or mid-session is ignored, and the next wake is a normal one`() {
        val m = Fake().also { it.s = DeskSession(it, muted = true) }
        m.s.onRing(); assertEquals(emptyList<String>(), m.take())
        val f = rig().live()
        f.s.onRing(); assertEquals(emptyList<String>(), f.take())
        val g = rig()
        g.s.onRing(); g.s.onSocketOpen(); g.s.onServer(msg("ended")); g.take(); g.s.onTimer()
        g.s.onWake(); g.s.onSocketOpen()
        assertEquals(true, "chime" !in g.log && hold in g.log) // a wake is quiet: no chime until he is heard
    }

    private val russian = """send {"type":"russian"}"""

    @Test fun `the menu's Russian tile opens a session as a wake does, then sends hold and russian in that order`() {
        val f = rig()
        f.s.onMenuRussian()
        assertEquals(listOf("detector false", "chime", "state listening", "open", "timer 3000"), f.take())
        f.s.onSocketOpen()
        assertEquals(listOf(hold, russian), f.take())
    }

    @Test fun `the Engineer tile and its call-back each open a listening talk, hold then the message`() {
        for ((pick, sent) in listOf<Pair<(DeskSession) -> Unit, String>>(
            { s: DeskSession -> s.onMenuEngineer() } to """send {"type":"engineer"}""",
            { s: DeskSession -> s.onEngineerCall() } to """send {"type":"engineer","call":true}""",
        )) {
            val f = rig(); pick(f.s)
            assertEquals(listOf("detector false", "chime", "state listening", "open", "timer 3000"), f.take())
            f.s.onSocketOpen()
            assertEquals(listOf(hold, sent), f.take())
        }
    }

    @Test fun `a call-back starts only from idle and never while muted`() {
        val f = rig(); f.s.onWake(); f.take()
        f.s.onEngineerCall(); assertEquals(emptyList<String>(), f.take()) // opening
        f.s.onSocketOpen(); f.take()
        f.s.onEngineerCall(); assertEquals(emptyList<String>(), f.take()) // live: no message on his talk
        val m = Fake().also { it.s = DeskSession(it, muted = true) }
        m.s.onEngineerCall(); assertEquals(emptyList<String>(), m.take())
    }

    @Test fun `a press and hold on the face chimes and listens at once`() {
        val f = rig()
        f.s.onHold()
        assertEquals(listOf("detector false", "chime", "state listening", "open", "timer 3000"), f.take())
        f.s.onSocketOpen()
        assertEquals(listOf(hold), f.take())
    }

    @Test fun `a press and hold while muted does nothing`() {
        val m = Fake().also { it.s = DeskSession(it, muted = true) }
        m.s.onHold()
        assertEquals(emptyList<String>(), m.take())
    }

    @Test fun `menu start still chimes`() { // the tiles that listen: Russian and the moods
        val f = rig(); f.s.onMenuRussian()
        assertEquals(true, "chime" in f.take())
        val m = rig(); m.s.onMenuMood("grumpy")
        assertEquals(true, "chime" in m.take())
    }

    @Test fun `a Russian pick that never connected does not carry into the next wake`() {
        val f = rig()
        f.s.onMenuRussian(); f.s.onSocketFailed(); f.take()
        f.s.onWake(); f.take(); f.s.onSocketOpen()
        assertEquals(listOf(hold), f.take())
    }

    @Test fun `the menu's Russian tile on an open session sends russian on it and opens nothing`() {
        val f = rig().live()
        f.s.onMenuRussian()
        assertEquals(listOf(russian), f.take())
    }

    @Test fun `a Russian pick during the slow card wait - the drill outlives its first card`() {
        val f = rig().live()
        f.s.onServer(msg("show", "card" to "{}", "card.kind" to "weather", "final" to false))
        f.s.onServer(msg("turnDone", "turn" to 1)); f.s.onPlaybackDrained(1)
        assertEquals("waiting", f.s.state); f.take()
        f.s.onMenuRussian()
        f.s.onServer(msg("state", "state" to "speaking")); f.s.onServer(msg("turnDone", "turn" to 2)); f.s.onPlaybackDrained(2) // the drill's start line
        assertEquals("listening", f.s.state)
        f.s.onServer(msg("show", "card" to "{}", "card.kind" to "reply", "final" to true)) // the first drill card
        f.s.onTimer() // the old card wait's limit
        assertEquals(emptyList<String>(), f.log.filter { it == "close" || it == end("card") })
    }

    @Test fun `the menu's Russian tile while muted does nothing`() {
        val m = Fake().also { it.s = DeskSession(it, muted = true) }
        m.s.onMenuRussian()
        assertEquals(emptyList<String>(), m.take())
    }

    private val spaPick = """send {"type":"app","app":"spa"}"""

    @Test fun `a menu app tile fetches its card and does not listen - no chime, no listening face, no hold`() {
        val f = rig()
        f.s.onMenuApp("spa")
        assertEquals(listOf("detector false", "open", "timer 3000"), f.take())
        f.s.onSocketOpen()
        assertEquals(listOf(spaPick, "timer 13000"), f.take())
        f.s.onServer(msg("show", "card" to "{}", "final" to true))
        assertEquals(listOf("face desk-card {}", end("card"), "close", "state waiting", "timer 500"), f.take())
        f.s.onTimer()
        assertEquals(listOf("detector true"), f.take()); assertTrue(f.s.idle)
        f.s.onWake(); f.take(); f.s.onSocketOpen() // the wake word then starts a normal talk
        assertEquals(listOf(hold), f.take())
    }

    @Test fun `an app tile whose card never comes ends on its own and the wake word is listened for again`() {
        val f = rig(); f.s.onMenuApp("spa"); f.s.onSocketOpen(); f.take()
        f.s.onTimer()
        assertEquals(listOf(end("card"), "close", "state waiting", "timer 500"), f.take())
        f.s.onTimer()
        assertEquals(listOf("detector true"), f.take()); assertTrue(f.s.idle)
    }

    @Test fun `another tile while an app card is still coming ends that fetch and starts its own`() {
        val f = rig(); f.s.onMenuApp("spa"); f.s.onSocketOpen(); f.take()
        f.s.onMenuApp("spa")
        assertEquals(listOf(end("menu"), "close", "state waiting", "detector false", "open", "timer 3000"), f.take())
        f.s.onSocketOpen(); f.take()
        f.s.onMenuRussian() // a tile that listens gets a talk of its own, with the hold
        assertEquals(listOf(end("menu"), "close", "state waiting", "detector false", "chime", "state listening", "open", "timer 3000"), f.take())
        f.s.onSocketOpen()
        assertEquals(listOf(hold, russian), f.take())
    }

    @Test fun `a menu app tile on an open session sends it there, a failed one does not carry, muted does nothing`() {
        val f = rig().live()
        f.s.onMenuApp("spa")
        assertEquals(listOf(spaPick), f.take())
        val g = rig(); g.s.onMenuApp("spa"); g.s.onSocketFailed(); g.take(); g.s.onWake(); g.take(); g.s.onSocketOpen()
        assertEquals(listOf(hold), g.take())
        val m = Fake().also { it.s = DeskSession(it, muted = true) }
        m.s.onMenuApp("spa")
        assertEquals(emptyList<String>(), m.take())
    }

    @Test fun `a second wake while a session is open is ignored - never two sockets`() { // Review Focus 5
        val f = rig()
        f.s.onWake(); f.s.onWake(); f.s.onSocketOpen(); f.s.onWake()
        f.s.onServer(msg("state", "state" to "thinking")); f.s.onWake()
        assertEquals(1, f.count("open"))
        assertEquals(1, f.count("chime"))
    }

    @Test fun `the socket failing before it opens shows offline, closes and resumes the detector`() { // Review Focus 2
        val f = rig()
        f.s.onWake(); f.take()
        f.s.onSocketFailed()
        assertEquals(listOf("state offline", "close", "detector true"), f.take())
    }

    @Test fun `no open within 3000 ms shows offline, and a late open is ignored`() { // Review Focus 2
        val f = rig()
        f.s.onWake(); f.take()
        f.s.onTimer()
        assertEquals(listOf("state offline", "close", "detector true"), f.take())
        f.s.onSocketOpen()
        assertEquals(emptyList<String>(), f.take())
    }

    @Test fun `offline stays until Hub answers again, then waiting`() {
        val f = rig()
        f.s.onWake(); f.s.onSocketFailed(); f.take()
        f.s.onHubBack()
        assertEquals(listOf("state waiting"), f.take())
        f.s.onHubBack() // not offline any more: nothing to do
        assertEquals(emptyList<String>(), f.take())
    }

    @Test fun `the Hub check failing while waiting shows offline once - no socket is touched and the detector stays on`() {
        val f = rig()
        f.s.onHubDown()
        assertEquals(listOf("state offline"), f.take())
        f.s.onHubDown()
        assertEquals(emptyList<String>(), f.take())
        f.s.onHubBack()
        assertEquals(listOf("state waiting"), f.take())
    }

    @Test fun `the Hub check does not disturb an open session`() {
        val f = rig().liveShown()
        f.s.onHubDown(); f.s.onHubBack()
        assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("state", "state" to "thinking"))
        assertEquals(listOf("state thinking"), f.take())
    }

    @Test fun `a wake while offline starts a new session`() {
        val f = rig()
        f.s.onWake(); f.s.onSocketFailed(); f.take()
        f.s.onWake()
        assertEquals(listOf("detector false", "listen", "open", "timer 3000"), f.take())
    }

    @Test fun `his words go out with the thinking state, then speaking`() {
        val f = rig().liveShown()
        f.s.onServer(msg("you", "text" to "what's on my calendar", "final" to true))
        assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("state", "state" to "thinking"))
        f.s.onServer(msg("state", "state" to "speaking"))
        assertEquals(listOf("state thinking heard=what's on my calendar", "state speaking heard=what's on my calendar", over), f.take()) // he can cut her off
    }

    @Test fun `a reply - after turnDone and drained playback it keeps listening for a follow-up, and Hub's quiet end resumes the detector`() {
        val f = rig().live()
        f.s.onServer(msg("you", "text" to "hello"))
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        f.s.onPlaybackDrained(1) // before turnDone: more audio may come
        assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("turnDone", "turn" to 1.0)) // a JSON number
        assertEquals(emptyList<String>(), f.take())
        f.s.onPlaybackDrained(1)
        assertEquals(listOf("""send {"type":"drained","turn":1}""", hold, "state listening heard=hello"), f.take())
        f.s.onServer(msg("ended", "reason" to "quiet")) // 6 s with no follow-up
        assertEquals(listOf("close", "state waiting", "detector true"), f.take())
        f.s.onWake()
        assertEquals(1, f.count("open"))
    }

    @Test fun `he cuts her off - Hub's listening state shows at once`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        f.s.onServer(msg("state", "state" to "listening"))
        assertEquals(listOf("state listening"), f.take())
    }

    @Test fun `playback drained for another turn is ignored`() {
        val f = rig().live()
        f.s.onServer(msg("turnDone", "turn" to 2))
        f.s.onPlaybackDrained(1)
        assertEquals(emptyList<String>(), f.take())
    }

    @Test fun `a question from Hub keeps it listening for one more hands-free turn`() { // Review Focus 3
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking"))
        f.s.onServer(msg("ask", "id" to 1, "text" to "Add it to Friday?"))
        f.s.onServer(msg("turnDone", "turn" to 1)); f.take()
        f.s.onPlaybackDrained(1)
        assertEquals(listOf("""send {"type":"drained","turn":1}""", hold, "state listening ask=Add it to Friday?"), f.take())
        // his yes runs the action; its result is a second turn, and after it he can still follow up
        f.s.onServer(msg("state", "state" to "speaking"))
        f.s.onServer(msg("turnDone", "turn" to 2)); f.take()
        f.s.onPlaybackDrained(2)
        assertEquals(listOf("""send {"type":"drained","turn":2}""", hold, "state listening ask=Add it to Friday?"), f.take())
    }

    @Test fun `the question leaves the face when Hub says it is settled`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking"))
        f.s.onServer(msg("ask", "id" to 1, "text" to "Add it to Friday?"))
        f.s.onServer(msg("turnDone", "turn" to 1))
        f.s.onPlaybackDrained(1); f.take() // listening, with the question on the face
        assertEquals("Add it to Friday?", f.s.ask)
        f.s.onServer(msg("asked", "id" to 1)) // he answered (or it timed out)
        assertEquals(null, f.s.ask)
        assertEquals(listOf("state listening"), f.take())
        f.s.onServer(msg("state", "state" to "thinking"))
        assertEquals(listOf("state thinking"), f.take())
    }

    @Test fun `a question settled before its turn ends is not on the next state either`() {
        val f = rig().liveShown()
        f.s.onServer(msg("ask", "id" to 1, "text" to "Sure?"))
        f.s.onServer(msg("asked", "id" to 1)); f.take()
        f.s.onServer(msg("state", "state" to "speaking"))
        assertEquals(listOf("state speaking", over), f.take())
    }

    @Test fun `a new wake starts with no old question or words`() {
        val f = rig().live()
        f.s.onServer(msg("you", "text" to "hello"))
        f.s.onServer(msg("ask", "id" to 1, "text" to "Sure?"))
        f.s.onSocketFailed(); f.s.onTimer(); f.take() // the session died with a question open
        f.s.onWake()
        assertEquals(null, f.s.ask); assertEquals(null, f.s.heard)
        assertEquals(listOf("detector false", "listen", "open", "timer 3000"), f.take())
    }

    @Test fun `wake then silence - the nothing face holds 1500 ms, then waiting and the detector resumes`() { // Review Focus 1
        val f = rig().liveShown()
        f.s.onServer(msg("nothing"))
        assertEquals(listOf("state nothing", "timer 1500"), f.take())
        f.s.onServer(msg("ended", "reason" to "nothing")) // Hub ends the session itself: the face must not jump to waiting yet
        f.s.onSocketFailed() // and its close is not an error
        assertEquals(listOf("close"), f.take())
        f.s.onTimer()
        assertEquals(listOf("close", "state waiting", "detector true"), f.take())
        f.s.onWake()
        assertEquals(1, f.count("open"))
    }

    @Test fun `a server error shows the error face for 2 s, then ends the session and resumes the detector`() {
        val f = rig().liveShown()
        f.s.onServer(msg("you", "text" to "hello"))
        f.s.onServer(msg("error", "message" to "Could not get an answer"))
        assertEquals(listOf("state error heard=hello", "timer 2000"), f.take())
        f.s.onServer(msg("state", "state" to "listening")) // Hub goes back to listening with no hold: ignored
        f.s.onWake()
        assertEquals(emptyList<String>(), f.take())
        f.s.onTimer()
        assertEquals(listOf(end("error"), "close", "state waiting", "detector true"), f.take())
    }

    @Test fun `the socket closing mid-session shows the error face, and no end is sent on the dead socket`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "thinking")); f.take()
        f.s.onSocketFailed()
        assertEquals(listOf("state error", "timer 2000"), f.take())
        f.s.onTimer()
        assertEquals(listOf("close", "state waiting", "detector true"), f.take())
    }

    @Test fun `ended from Hub closes, waits and resumes the detector, and a late socket close is not an error`() {
        val f = rig().live()
        f.s.onServer(msg("ended", "reason" to "silence"))
        f.s.onSocketFailed()
        assertEquals(listOf("close", "state waiting", "detector true"), f.take())
    }

    @Test fun `heard and ask are cleared when the session ends`() {
        val f = rig().liveShown()
        f.s.onServer(msg("you", "text" to "hello"))
        f.s.onServer(msg("ask", "id" to 1, "text" to "Sure?"))
        f.s.onServer(msg("ended"))
        assertEquals(listOf("close", "state waiting", "detector true"), f.take())
    }

    @Test fun `mute stops the detector and refuses a wake - unmute resumes it when waiting`() {
        val f = rig()
        f.s.toggleMute()
        assertTrue(f.s.muted)
        assertEquals(listOf("detector false", "state waiting muted"), f.take())
        f.s.onWake()
        assertEquals(emptyList<String>(), f.take())
        f.s.toggleMute()
        assertFalse(f.s.muted)
        assertEquals(listOf("detector true", "state waiting"), f.take())
    }

    @Test fun `mute during an open session ends it - end is sent, the socket closes and the face goes muted`() {
        val f = rig().live()
        f.s.onServer(msg("you", "text" to "hello"))
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        f.s.toggleMute()
        assertEquals(listOf("detector false", end("mute"), "close", "state waiting muted"), f.take())
        f.s.onServer(msg("state", "state" to "thinking")); f.s.onSocketFailed(); f.s.onPlaybackDrained(1); f.s.onTimer() // late events from the ended session
        assertEquals(emptyList<String>(), f.take())
        f.s.toggleMute()
        assertEquals(listOf("detector true", "state waiting"), f.take())
        f.s.onWake()
        assertEquals(1, f.count("open"))
    }

    @Test fun `mute while the socket is still opening closes it without sending end`() {
        val f = rig()
        f.s.onWake(); f.take()
        f.s.toggleMute()
        assertEquals(listOf("detector false", "close", "state waiting muted"), f.take())
        f.s.onSocketOpen(); f.s.onTimer()
        assertEquals(emptyList<String>(), f.take())
    }

    @Test fun `messages the robot does not use are ignored - duck, restore, timing, unknown or broken ones`() {
        val f = rig().liveShown()
        for (m in listOf(msg("duck"), msg("restore"), msg("timing", "turn" to 1), msg("clause", "turn" to 1, "text" to "Hi"), msg("asked", "id" to 1), msg("acting"), msg("actDone", "text" to ""),
            msg("somethingNew", "x" to null), mapOf("no" to "type"), emptyMap(), msg("state"), msg("state", "state" to 7), msg("you"), msg("turnDone"), msg("turnDone", "turn" to "one"))) f.s.onServer(m)
        assertEquals(emptyList<String>(), f.take())
        assertEquals(null, f.s.ask) // an `asked` with no question open changes nothing
        f.s.onServer(msg("state", "state" to "thinking")) // and the session still works
        assertEquals(listOf("state thinking"), f.take())
    }

    @Test fun `a session starts muted when the stored flag says so`() {
        val f = Fake()
        f.s = DeskSession(f, muted = true)
        f.s.onWake()
        assertEquals(emptyList<String>(), f.take())
    }

    @Test fun `a stale timer does nothing`() {
        val f = rig()
        f.s.onTimer()
        f.live()
        f.s.onTimer() // the 3 s open limit fires after the socket opened
        assertEquals(emptyList<String>(), f.take())
    }

    // ---- v2: moods and cards go to the face page ----

    @Test fun `a mood from Hub goes to the face as a desk-mood event, only while the session is live`() {
        val f = rig().live()
        f.s.onServer(msg("mood", "turn" to 1, "mood" to "proud"))
        assertEquals(listOf("""face desk-mood {"mood":"proud"}"""), f.take())
        val idle = rig()
        idle.s.onServer(msg("mood", "turn" to 1, "mood" to "proud"))
        assertEquals(emptyList<String>(), idle.take())
    }

    @Test fun `a mood that is not a plain word is dropped`() {
        val f = rig().live()
        f.s.onServer(msg("mood", "turn" to 1, "mood" to "x\"});alert(1)//"))
        f.s.onServer(msg("mood", "turn" to 1))
        assertEquals(emptyList<String>(), f.take())
    }

    private val calendar = """{"kind":"calendar","state":"ok","heading":"Today","lines":["14:30 Dentist"]}"""
    private val loading = """{"kind":"weather","state":"loading","heading":"Weather","lines":[]}"""
    private val weather = """{"kind":"weather","state":"ok","heading":"Weather","lines":["Now 9°C"]}"""

    @Test fun `a card from Hub goes to the face as a desk-card event, only while the session is live`() {
        val f = rig().live()
        f.s.onServer(msg("show", "turn" to 1, "card" to calendar, "final" to true))
        assertEquals(listOf("face desk-card $calendar"), f.take())
        val idle = rig()
        idle.s.onServer(msg("show", "turn" to 1, "card" to calendar, "final" to true))
        assertEquals(emptyList<String>(), idle.take())
    }

    @Test fun `her voice ends while a card is still loading - the socket stays open for the final card, then the session ends`() { // R7
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking"))
        f.s.onServer(msg("show", "turn" to 1, "card" to loading, "final" to false))
        f.s.onServer(msg("turnDone", "turn" to 1)); f.take()
        f.s.onPlaybackDrained(1)
        assertEquals(listOf("""send {"type":"drained","turn":1}""", "state waiting", "timer 13000"), f.take()) // Hub gives a card 12 s
        f.s.onServer(msg("show", "turn" to 1, "card" to weather, "final" to true)) // 2 s later
        assertEquals(listOf("face desk-card $weather", end("card"), "close", "state waiting", "timer 500"), f.take())
        f.s.onTimer()
        assertEquals(listOf("detector true"), f.take())
    }

    @Test fun `the final card never comes - the session ends 5 s after her voice`() { // R7
        val f = rig().live()
        f.s.onServer(msg("show", "turn" to 1, "card" to loading, "final" to false))
        f.s.onServer(msg("turnDone", "turn" to 1)); f.take()
        f.s.onPlaybackDrained(1); f.take()
        f.s.onTimer()
        assertEquals(listOf(end("card"), "close", "state waiting", "timer 500"), f.take())
        f.s.onServer(msg("show", "turn" to 1, "card" to weather, "final" to true)) // too late: dropped
        assertEquals(emptyList<String>(), f.take())
    }

    @Test fun `the final card came before her voice ended - it listens for a follow-up at once`() {
        val f = rig().live()
        f.s.onServer(msg("show", "turn" to 1, "card" to loading, "final" to false))
        f.s.onServer(msg("show", "turn" to 1, "card" to weather, "final" to true))
        f.s.onServer(msg("turnDone", "turn" to 1)); f.take()
        f.s.onPlaybackDrained(1)
        assertEquals(listOf("""send {"type":"drained","turn":1}""", hold, "state listening"), f.take())
    }

    // ---- v2: the timer is kept by the phone ----

    private fun timerCard(seconds: Int) = """{"kind":"timer","state":"ok","heading":"Timer","lines":[],"seconds":$seconds}"""
    private fun timerShow(seconds: Int) = msg("show", "turn" to 1, "card" to timerCard(seconds), "card.kind" to "timer", "card.seconds" to seconds, "final" to true)

    @Test fun `a timer card sets the phone's timer and still goes to the face`() {
        val f = rig().live()
        f.s.onServer(timerShow(600))
        assertEquals(listOf("face desk-card ${timerCard(600)}", "timer-set 600"), f.take())
    }

    @Test fun `a timer card with 0 seconds cancels the timer`() {
        val f = rig().live()
        f.s.onServer(timerShow(0))
        assertEquals(listOf("face desk-card ${timerCard(0)}", "timer-set 0"), f.take())
    }

    @Test fun `a timer card while no session is live is ignored`() {
        val f = rig()
        f.s.onServer(timerShow(600))
        assertEquals(emptyList<String>(), f.take())
    }

    @Test fun `any other card sets no timer`() {
        val f = rig().live()
        f.s.onServer(msg("show", "turn" to 1, "card" to calendar, "card.kind" to "calendar", "final" to true))
        assertEquals(listOf("face desk-card $calendar"), f.take())
    }

    // ---- v2: "what's this?" ----

    @Test fun `a look from Hub asks for one photo, only while the session is live`() {
        val f = rig().live()
        f.s.onServer(msg("look", "turn" to 1))
        assertEquals(listOf("look 1"), f.take())
        val idle = rig()
        idle.s.onServer(msg("look", "turn" to 1))
        assertEquals(emptyList<String>(), idle.take())
    }

    @Test fun `the photo is taken only when the look message has arrived and everything sent has played`() {
        assertEquals(false, snapDue(lookTurn = null, played = 48000, enqueued = 48000)) // playback is empty, but Hub has not said look
        assertEquals(false, snapDue(lookTurn = null, played = 0, enqueued = 0))
        assertEquals(false, snapDue(lookTurn = 1, played = 24000, enqueued = 48000)) // "3, 2, 1" is still playing
        assertEquals(false, snapDue(lookTurn = 1, played = 0, enqueued = 0)) // nothing was ever sent to play
        assertEquals(true, snapDue(lookTurn = 1, played = 48000, enqueued = 48000))
    }

    @Test fun `idle is true only while no session is open`() {
        val f = rig()
        assertTrue(f.s.idle)
        f.s.onWake(); assertFalse(f.s.idle)
        f.s.onSocketOpen(); assertFalse(f.s.idle)
        f.s.onServer(msg("ended")); f.s.onTimer() // ended, then the cool-down is over
        assertTrue(f.s.idle)
    }

    @Test fun `a wave while he speaks cuts the sound first, then tells Hub, and Hub's ended brings him back to waiting`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        assertTrue(f.s.onWave { 120 })
        assertEquals(listOf("cut", """send {"type":"stop","by":"wave","turn":1,"seconds":2.5,"ms":120}"""), f.take())
        f.s.onServer(msg("state", "state" to "listening"))
        assertEquals(listOf("state listening"), f.take())
        f.s.onServer(msg("ended", "reason" to "stop"))
        assertEquals(listOf("close", "state waiting", "detector true"), f.take())
    }

    @Test fun `a wave at any other moment is not a stop`() {
        val fresh = rig()
        val listening = rig().live()
        val thinking = rig().live().also { it.s.onServer(msg("state", "state" to "thinking")); it.take() }
        val ended = rig().live().also { it.s.onServer(msg("state", "state" to "speaking")); it.s.onServer(msg("ended")); it.take() }
        for (f in listOf(fresh, listening, thinking, ended)) {
            assertFalse(f.s.onWave { 0 })
            val l = f.take()
            assertFalse(l.toString(), l.any { it == "cut" || it.startsWith("send {\"type\":\"stop\"") })
        }
    }

    @Test fun `a wave with nothing of his playing is not a stop`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        f.cut = null
        assertFalse(f.s.onWave { 0 })
        assertEquals(listOf("cut"), f.take())
    }

    @Test fun `the stop message - a wave has no score, the wake word has it to two places`() {
        assertEquals("""{"type":"stop","by":"wave","turn":1,"seconds":2.5,"ms":120}""", DeskSession.stop("wave", Cut(1, 2.5), 120))
        assertEquals("""{"type":"stop","by":"wake","turn":3,"seconds":1.5,"ms":40,"score":0.75}""", DeskSession.stop("wake", Cut(3, 1.5), 40, 0.75f))
        assertEquals("""{"type":"devices","wakeSkip":"own","score":0.75}""", DeskSession.wakeSkip(0.75f))
        assertEquals(0.83, DeskSession.two(0.826f), 0.0)
    }

    @Test fun `the wake word while he speaks cuts the sound first, tells Hub with the score, chimes and listens - the session stays open`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        assertEquals(WakeCut.CUT, f.s.onWakeCut(0.75f) { 40 })
        assertEquals(listOf("cut", """send {"type":"stop","by":"wake","turn":1,"seconds":2.5,"ms":40,"score":0.75}""", "chime", "state listening"), f.take())
        assertFalse(f.s.idle)
        f.s.onServer(msg("state", "state" to "listening")) // Hub agrees
        assertEquals(listOf("state listening"), f.take())
        f.s.onServer(msg("state", "state" to "thinking")) // his next words are being answered
        assertEquals(listOf("state thinking"), f.take())
    }

    @Test fun `after a wake cut with nothing said, Hub's quiet end brings him back to waiting with the detector on`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking"))
        f.s.onWakeCut(0.75f) { 40 }; f.take()
        f.s.onServer(msg("ended", "reason" to "quiet"))
        assertEquals(listOf("close", "state waiting", "detector true"), f.take())
    }

    @Test fun `the wake word at any other moment is ignored`() {
        val fresh = rig()
        val listening = rig().live()
        val thinking = rig().live().also { it.s.onServer(msg("state", "state" to "thinking")); it.take() }
        val ended = rig().live().also { it.s.onServer(msg("state", "state" to "speaking")); it.s.onServer(msg("ended")); it.take() }
        for (f in listOf(fresh, listening, thinking, ended)) {
            assertEquals(WakeCut.NO, f.s.onWakeCut(0.75f) { 0 })
            assertEquals(emptyList<String>(), f.take())
        }
    }

    @Test fun `the wake word while his own line says the name is skipped and logged - nothing is cut`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        f.naming = true
        assertEquals(WakeCut.OWN, f.s.onWakeCut(0.75f) { 0 })
        assertEquals(listOf("""send {"type":"devices","wakeSkip":"own","score":0.75}"""), f.take())
        assertEquals("speaking", f.s.state)
    }

    @Test fun `the wake word with nothing of his playing is not a cut`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        f.cut = null
        assertEquals(WakeCut.NO, f.s.onWakeCut(0.75f) { 0 })
        assertEquals(listOf("cut"), f.take())
    }

    @Test fun `the wake word is watched for while he thinks and speaks, and at no other time`() {
        val f = rig().live()
        assertEquals(emptyList<Boolean>(), f.watch)
        f.s.onServer(msg("state", "state" to "thinking"))
        f.s.onServer(msg("state", "state" to "speaking"))
        assertEquals(listOf(true), f.watch)
        f.s.onServer(msg("turnDone", "turn" to 1)); f.s.onPlaybackDrained(1) // listening for a follow-up
        assertEquals(listOf(true, false), f.watch)
        f.s.onServer(msg("state", "state" to "speaking"))
        f.s.onWakeCut(0.75f) { 0 } // a cut ends the watch
        assertEquals(listOf(true, false, true, false), f.watch)
        f.s.onServer(msg("state", "state" to "thinking")); f.s.onServer(msg("ended"))
        assertEquals(listOf(true, false, true, false, true, false), f.watch)
    }

    @Test fun `quiet mode - Hub's quiet message is kept, saved and shown on the face at once`() {
        val f = rig().liveShown()
        f.s.onServer(msg("quiet", "on" to true))
        assertTrue(f.s.quiet)
        assertEquals(listOf("quiet true", "state listening quiet"), f.take())
        f.s.onServer(msg("quiet", "on" to true)) // the same again: nothing to do
        assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("quiet", "on" to false))
        assertFalse(f.s.quiet)
        assertEquals(listOf("quiet false", "state listening"), f.take())
    }

    @Test fun `quiet mode - a quiet turnDone beeps once, then the drained turn listens for a follow-up`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "thinking")); f.take()
        f.s.onServer(msg("show", "card" to """{"kind":"reply"}""", "card.kind" to "reply", "final" to true))
        f.s.onServer(msg("turnDone", "turn" to 1, "quiet" to true))
        assertEquals(listOf("""face desk-card {"kind":"reply"}""", "beep"), f.take())
        f.s.onPlaybackDrained(1)
        assertEquals(listOf("""send {"type":"drained","turn":1}""", hold, "state listening"), f.take())
    }

    @Test fun `a spoken turnDone does not beep`() {
        val f = rig().live()
        f.s.onServer(msg("state", "state" to "speaking")); f.take()
        f.s.onServer(msg("turnDone", "turn" to 1))
        assertEquals(0, f.count("beep"))
    }

    @Test fun `quiet mode can start on, and a session ending does not clear it`() {
        val f = Fake().also { it.s = DeskSession(it, quiet = true) }
        assertTrue(f.s.quiet)
        f.live()
        f.s.onServer(msg("ended", "reason" to "quiet"))
        assertTrue(f.s.quiet)
        assertEquals(listOf("close", "state waiting quiet", "detector true"), f.take())
    }

    @Test fun `Hub's game message starts the game only after the talk has ended`() {
        val f = rig().live()
        f.s.onServer(msg("game", "game" to "rps"))
        assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("ended", "reason" to "game"))
        assertEquals(listOf("close", "state waiting", "detector true", "game rps"), f.take())
    }

    @Test fun `Hub's game message starts noughts and crosses too`() {
        val f = rig().live()
        f.s.onServer(msg("game", "game" to "ttt"))
        assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("ended", "reason" to "game"))
        assertEquals(listOf("close", "state waiting", "detector true", "game ttt"), f.take())
    }

    @Test fun `Hub's game message starts the focus break too`() {
        val f = rig().live()
        f.s.onServer(msg("game", "game" to "focus"))
        assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("ended", "reason" to "game"))
        assertEquals(listOf("close", "state waiting", "detector true", "game focus"), f.take())
    }

    @Test fun `Hub's game message opens the game menu too`() {
        val f = rig().live()
        f.s.onServer(msg("game", "game" to "menu"))
        assertEquals(emptyList<String>(), f.take())
        f.s.onServer(msg("ended", "reason" to "game"))
        assertEquals(listOf("close", "state waiting", "detector true", "game menu"), f.take())
    }

    @Test fun `a bad game name is dropped, and a talk that ends by mute starts no game`() {
        val f = rig().live()
        f.s.onServer(msg("game", "game" to "RPS!")); f.s.onServer(msg("ended", "reason" to "game"))
        assertFalse(f.take().any { it.startsWith("game") })
        val m = rig().live()
        m.s.onServer(msg("game", "game" to "rps")); m.s.toggleMute(); m.s.onServer(msg("ended", "reason" to "game"))
        assertFalse(m.take().any { it.startsWith("game") })
    }

    @Test fun `the next talk does not start an old game`() {
        val f = rig().live()
        f.s.onServer(msg("game", "game" to "rps")); f.s.onServer(msg("ended", "reason" to "game")); f.take()
        f.s.onWake(); f.s.onSocketOpen(); f.s.onServer(msg("ended", "reason" to "done"))
        assertFalse(f.take().any { it.startsWith("game") })
    }
}
