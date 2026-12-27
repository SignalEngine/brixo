package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Two fists together held still in front of his chest: the start of every game (Focus.kt FistHold). One frame every 100 ms from 0.
class FistHoldTest {
    // The first `now` at which a new FistHold says the hold is complete. null: never in n frames.
    private fun first(n: Int, brow: Float? = .45f, times: (Int) -> Long = { it * 100L }, f: (Int) -> List<HandFrame>): Long? {
        val h = FistHold()
        for (i in 0 until n) if (h.onFrame(f(i), times(i), brow)) return times(i)
        return null
    }
    private val pair = fPair(0, cy = .8f)

    @Test fun theHoldNeedsOneSecond() = assertEquals(1000L, first(30) { pair })
    @Test fun twoMissingFramesDoNotDelayIt() = assertEquals(1000L, first(30) { if (it in 3..4) emptyList() else pair })
    @Test fun threeMissingFramesInARowDelayIt() = assertEquals(1400L, first(30) { if (it in 3..5) emptyList() else pair })
    @Test fun fourMissingFramesStartAgain() = assertEquals(1700L, first(30) { if (it in 3..6) emptyList() else pair })
    @Test fun fistsThatMoveStartAgain() = assertEquals(1600L, first(30) { fPair(0, cy = .8f, cx = if (it < 6) .5f else .6f) })
    @Test fun aGapInTheFramesStartsAgain() = assertEquals(1900L, first(30, times = { if (it < 6) it * 100L else 900L + (it - 6) * 100L }) { pair })
    @Test fun oneFistOpenHandsApartOrOverlappingNeverStart() {
        assertNull(first(40) { listOf(pair[0]) })
        assertNull(first(40) { fPair(0, cy = .8f, out = T_FLAT) })
        assertNull(first(40) { fPair(0, cy = .8f, gap = 2.5f) })
        assertNull(first(40) { fPair(0, cy = .8f, gap = .2f) })
    }
    @Test fun withABrowTheFistsMustBeTwoFistSizesUnderIt() {
        assertEquals(1000L, first(30, brow = .45f) { pair })
        assertNull(first(30, brow = .45f) { fPair(0, cy = .6f) })
    }
    @Test fun aPairWithNoBrowNeverOpens() {
        assertNull(first(40, brow = null) { pair })
        assertNull(first(40, brow = null) { fPair(0, cy = .95f) })
    }
    @Test fun fistsCloserThanSevenTenthsOfAFistAreNotAPair() {
        assertEquals(1000L, first(30) { fPair(0, cy = .8f, gap = .75f) })
        assertNull(first(40) { fPair(0, cy = .8f, gap = .65f) })
    }
    @Test fun theStartSaysWhatItSaw() {
        val h = FistHold(); var done = false
        for (i in 0..10) done = h.onFrame(pair, i * 100L, .45f)
        assertTrue(done)
        val n = h.numbers()
        assertTrue("gap ${n[0]}", n[0] in .9f..1.1f); assertTrue("level ${n[1]}", n[1] <= .05f); assertTrue("y ${n[2]}", n[2] in .79f..(.81f))
        assertEquals(.45f, n[3]); assertEquals(1f, n[4]); assertEquals(1000f, n[5])
        assertEquals(11, h.left.size)
    }
    @Test fun aPairThatIsTooHighIsTimedAndDescribed() {
        val h = FistHold()
        for (i in 0 until 12) assertFalse(h.onFrame(fPair(0, cy = .55f), i * 100L, .45f))
        assertEquals(1100L, h.highMs(1100))
        assertTrue(h.highNote, h.highNote.startsWith("y 0.55, floor 0.65, gap "))
    }
}

// The cursor over the 3 tiles of the game menu (Focus.kt ColCursor with 3 tiles; down = the tiles are stacked).
class TileCursorTest {
    private val unit = ColCursor.STEP * handSize(tAim(.5f, .5f, 0f, T_POINT))
    private var now = 0L
    private fun ColCursor.at(x: Float, y: Float, n: Int = 14) = repeat(n) { onFrame(tAim(x, y, 0f, T_POINT), now); now += 100 }

    @Test fun threeTilesStartOnTheMiddleOne() { val c = ColCursor(3); c.at(.5f, .5f, 1); assertEquals(1, c.col) }
    @Test fun stackedTilesFollowTheFingerDownNotAcross() {
        val c = ColCursor(3, down = true); c.at(.5f, .5f, 1)
        c.at(.5f, .5f + unit); assertEquals(2, c.col)
        c.at(.5f + 3 * unit, .5f + unit); assertEquals(2, c.col)
        c.at(.5f, .5f - unit); assertEquals(0, c.col)
    }
    @Test fun sideBySideTilesAreMirrored() { val c = ColCursor(3); c.at(.5f, .5f, 1); c.at(.5f - unit, .5f); assertEquals(2, c.col) }
    @Test fun pastTheLastTileItStops() {
        val c = ColCursor(3, down = true); c.at(.5f, .5f, 1)
        c.at(.5f, .5f + 5 * unit); assertEquals(2, c.col); assertTrue("${c.px}", c.px <= 2.25f)
    }
}

private fun String.state() = Regex("\"state\":\"(\\w+)\"").find(this)!!.groupValues[1]
private fun String.at() = Regex("\"at\":(\\d+)").find(this)!!.groupValues[1].toLong()
private fun String.has(vararg bits: String) = bits.all { it in this }
private val M_UNIT = ColCursor.STEP * handSize(tAim(.5f, .5f, 0f, T_POINT))
// One frame every 100 ms. events: every picture the menu sent, in order. picks: the games it started.
private class MenuRig(val tall: Boolean = true, features: Set<String>? = null) {
    val events = mutableListOf<String>(); val clips = mutableListOf<Pair<Int, String>>(); val notes = mutableListOf<String>(); val picks = mutableListOf<Pair<String, Long>>()
    val g = GameMenu({ f, label -> clips += f.size to label }, { notes += it }, { name, at -> picks += name to at }, { events += it }, features = { features }, fists = true)
    var now = 0L
    // Tiles across on the list now showing (sideways it depends on the count).
    fun cols(): Int = if (tall) GameMenu.COLS_TALL else GameMenu.colsWide(if (g.currentPicture()?.contains("\"tiles\":[\"rps\"") == true) GameMenu.GAMES.size else GameMenu.APPS.size)
    fun feed(hands: List<HandFrame>, allowed: Boolean = true, brow: Float? = null) { g.onFrame(hands.map { it.copy(ms = now) }, now, allowed, brow, tall); now += 100 }
    fun take() = events.toList().also { events.clear() }
    fun idle(ms: Long) = repeat((ms / 100).toInt()) { feed(emptyList()) }
    fun fists(ms: Long = 1100, cy: Float = .8f, brow: Float? = .45f) = repeat((ms / 100).toInt()) { feed(fPair(0, cy = cy), brow = brow) }
    // His pointing hand where the cursor is on this tile (the cursor first appeared with the hand at .5, .5 = the middle tile).
    // The tiles are a grid (2 across upright; sideways by tile count), row by row; a new cursor starts on tile 1.
    fun on(tile: Int): List<HandFrame> { val cols = cols(); val dc = tile % cols - 1 % cols; val dr = tile / cols - 1 / cols; return listOf(tAim(.5f - dc * M_UNIT, .5f + dr * M_UNIT, 0f, T_POINT)) }
    fun until(vararg states: String, max: Int = 400, hands: () -> List<HandFrame> = { emptyList() }): String {
        repeat(max) { val n = events.size; feed(hands()); events.drop(n).firstOrNull { it.state() in states }?.let { return it } }
        error("no ${states.toList()}: $events")
    }
    fun voice(): MenuRig { g.start("voice", now, tall); return this }
    // Opened by crossed arms: with fists, the only kind of menu that reads his hands.
    fun arms(): MenuRig { g.start("arms", now, tall); return this }
    // The menu with the games grid up (the Games tile, tapped), its events dropped: the tile mechanics tests run on it.
    fun games(): MenuRig { arms(); g.tap(GameMenu.APPS.indexOf("games"), now); events.clear(); return this }
    val top: Int get() = Regex("\"top\":(\\d+)").find(g.currentPicture()!!)!!.groupValues[1].toInt()
    // The finger on a row slot of the scrolling grid, counted from the slot of the first visible row (-1 = the up strip, 4 or 2 = the down strip); the column of tile.
    fun slot(tile: Int, dr: Int): List<HandFrame> { val cols = if (tall) GameMenu.COLS_TALL else GameMenu.COLS_WIDE; return listOf(tAim(.5f - (tile % cols - 1 % cols) * M_UNIT, .5f + dr * M_UNIT, 0f, T_POINT)) }
    // He points his way to an app tile and holds: down to the "More" strip until its row is in view, then onto the row. The picked event.
    fun pickApp(tile: Int): String {
        val cols = if (tall) GameMenu.COLS_TALL else GameMenu.COLS_WIDE; val row = tile / cols; val vis = GameMenu.VISIBLE / cols
        arms(); idle(600); feed(on(1))
        repeat(200) { if (row >= top + vis) feed(slot(tile, vis)) }
        return until("picked") { slot(tile, row - top) }
    }
    // An arms open, the 600 ms with no pointing, then the cursor on the middle tile. The event that shows it.
    fun pointing(): String { games(); idle(600); feed(on(1)); return events.last() }
    fun reachSlot(tile: Int, dr: Int): String { repeat(20) { val e = until("open") { slot(tile, dr) }; if (e.has(""""cur":$tile,""")) return e }; error("never on $tile: $events") }
    fun reach(tile: Int): String { repeat(20) { val e = until("open") { on(tile) }; if (e.has(""""cur":$tile,""")) return e }; error("never on $tile: $events") }
}

// The game menu's state machine (GameMenu.kt).
class GameMenuTest {
    @Test fun twoFistsHeldOneSecondOpenTheMenuAndTheLogHasTheNumbers() {
        val r = MenuRig(); r.fists()
        assertEquals(listOf("dots1", "dots2", "open"), r.events.map { it.state() })
        assertEquals("""{"game":"rps","state":"dots1","round":0,"james":0,"jarvis":0,"n":1,"at":0}""", r.events[0])
        assertEquals(500L, r.events[1].at())
        assertEquals("""{"game":"menu","state":"open","cur":-1,"fill":0,"tall":true,"tiles":["mood","games","cook","engineer","russian","weather","water","heaters","hoover","reminders","shopping","lifehub"],"top":0,"by":"fists","fists":[1.00,0.00,0.80,0.45,1.00,1000],"at":1000}""", r.events[2])
        assertEquals(listOf(11 to "fists", 11 to "fists"), r.clips)
        assertTrue(r.g.on); assertEquals(r.events[2], r.g.currentPicture())
    }
    @Test fun crossedArmsHeldOpenTheMenu() {
        val r = MenuRig(); repeat(10) { r.feed(tCrossed()) }
        assertEquals("open", r.events.last().state())
        assertTrue(r.events.last().contains("\"by\":\"arms\""))
        assertEquals(listOf("cross", "cross"), r.clips.map { it.second })
        assertTrue(r.g.on)
    }
    @Test fun fistsTogetherOpenNothingByDefault() {
        val events = mutableListOf<String>(); val g = GameMenu(emit = { events += it })
        repeat(20) { g.onFrame(fPair(0, cy = .8f).map { h -> h.copy(ms = it * 100L) }, it * 100L, true, .45f, true) }
        assertFalse(g.on); assertTrue(events.isEmpty())
    }
    @Test fun crossedArmsThatMoveOpenNothing() { val r = MenuRig(); repeat(30) { r.feed(tCrossed(cx = .3f + .08f * it)) }; assertFalse(r.g.on) }
    @Test fun nineTenthsOfASecondOpensNothingAndIsNoted() {
        val r = MenuRig(); r.fists(1000); r.idle(400)
        assertEquals(listOf("dots1", "dots2"), r.events.map { it.state() })
        assertEquals(1, r.notes.size); assertTrue(r.notes[0], r.notes[0].startsWith("menu near miss: held 900 ms, gap "))
        assertFalse(r.g.on)
    }
    @Test fun fistsAtFaceHeightOpenNothingTheLogSaysTooHighAndOneHintGoesOut() {
        val r = MenuRig(); r.fists(2000, cy = .55f, brow = .45f)
        assertEquals(listOf("""{"game":"menu","state":"hint","cur":-1,"fill":0,"tall":true,"at":1000}"""), r.events)
        assertFalse(r.g.on); assertNull(r.g.currentPicture())
        assertEquals(1, r.notes.size); assertTrue(r.notes[0], r.notes[0].startsWith("menu fists too high: y 0.55, floor 0.65"))
        r.fists(1100, brow = .45f)
        assertEquals("open", r.events.last().state())
    }
    @Test fun fistsWithNoBrowOpenNothing() {
        val r = MenuRig(); r.fists(3000, brow = null)
        assertEquals(emptyList<String>(), r.events); assertEquals(emptyList<String>(), r.notes); assertFalse(r.g.on)
    }
    @Test fun aVoiceOpenHasNoPose() = assertEquals(listOf("""{"game":"menu","state":"open","cur":-1,"fill":0,"tall":true,"tiles":["mood","games","cook","engineer","russian","weather","water","heaters","hoover","reminders","shopping","lifehub"],"top":0,"by":"voice","at":0}"""), MenuRig().voice().events)
    @Test fun theGridHasSixTilesAndEveryOneCanBePickedByPointingInBothLayouts() {
        assertEquals(listOf("rps", "focus", "edge", "dots", "countdown", "back"), GameMenu.GAMES)
        for (tall in listOf(true, false)) for (tile in 0..4) {
            val r = MenuRig(tall); r.games(); r.idle(600); r.feed(r.on(1))
            val p = r.until("picked") { r.on(tile) }
            assertTrue("$tall $tile $p", p.has(""""pick":"${GameMenu.GAMES[tile]}""""))
        }
    }
    @Test fun nonGridAppTilesCanBePickedByPointingInBothLayoutsScrollingToTheLastRow() {
        assertEquals(listOf("mood", "games", "cook", "engineer", "russian", "weather", "water", "heaters", "hoover", "reminders", "shopping", "lifehub"), GameMenu.APPS)
        for (tall in listOf(true, false)) for (tile in GameMenu.APPS.indices.filter { GameMenu.APPS[it] != "games" && GameMenu.APPS[it] != "mood" }) { // games and mood swap grids
            val r = MenuRig(tall); val p = r.pickApp(tile)
            assertTrue("$tall $tile $p", p.has(""""pick":"${GameMenu.APPS[tile]}""""))
        }
    }
    @Test fun appTilesFollowTheFeaturesHubHasOn() {
        val core = listOf("mood", "games", "cook", "weather", "water", "reminders", "shopping", "lifehub")
        assertEquals(GameMenu.APPS, GameMenu.appsFor(null)) // never fetched: all tiles
        assertEquals(core, GameMenu.appsFor(emptySet()))
        assertEquals(core.take(3) + "russian" + core.drop(3), GameMenu.appsFor(setOf("language")))
        assertEquals(core.take(3) + "engineer" + core.drop(3), GameMenu.appsFor(setOf("engineer")))
        assertEquals(GameMenu.APPS, GameMenu.appsFor(setOf("engineer", "language", "heaters", "hoover", "lights")))
    }
    @Test fun theSmallestMenuIsEightTilesAndEveryTileCanBePickedUprightAndSideways() {
        val core = GameMenu.appsFor(emptySet())
        for (tall in listOf(true, false)) {
            val shown = MenuRig(tall, emptySet()).voice().g.currentPicture()!!
            assertTrue("$tall $shown", shown.has(core.joinToString(",", "\"tiles\":[", "]") { "\"$it\"" }))
            for (tile in core.indices.filter { core[it] != "games" && core[it] != "mood" }) {
                val r = MenuRig(tall, emptySet()); val p = r.pickApp(tile)
                assertTrue("$tall $tile $p", p.has(""""pick":"${core[tile]}""""))
            }
        }
    }
    @Test fun backFromGamesKeepsTheFilteredList() {
        val r = MenuRig(true, emptySet()).voice(); r.g.tap(1, r.now); r.g.tap(GameMenu.GAMES.indexOf("back"), r.now)
        assertTrue(r.g.currentPicture()!!, r.g.currentPicture()!!.has(""""tiles":["mood","games","cook","weather""""))
    }
    @Test fun moodSwapsToMoodGridAndMoodPickIsEmitted() {
        assertEquals(listOf("cheeky", "grumpy", "rude", "normal", "back"), GameMenu.MOODS)
        val r = MenuRig(); r.voice(); r.g.tap(GameMenu.APPS.indexOf("mood"), r.now)
        assertTrue(r.events.last().contains(""""tiles":["cheeky","grumpy","rude","normal","back"]"""))
        r.g.tap(GameMenu.MOODS.indexOf("grumpy"), r.now)
        assertTrue(r.events.last().contains(""""pick":"grumpy"""))
        val back = MenuRig(); back.voice(); back.g.tap(GameMenu.APPS.indexOf("mood"), back.now); back.g.tap(GameMenu.MOODS.indexOf("back"), back.now)
        assertTrue(back.events.last().contains(""""tiles":["mood","games","cook"""))
    }
    @Test fun aFingerOnTheMoreStripScrollsARowEverySevenTenthsAndNeverPicksByItself() {
        val r = MenuRig(false); r.arms(); r.idle(600); r.feed(r.on(1)) // sideways: 4 across, 2 rows in view, 3 rows
        r.take()
        var e = r.until("open") { r.slot(1, 2) }
        while (!e.has(""""strip":"down"""")) e = r.until("open") { r.slot(1, 2) }
        assertTrue(e, e.has(""""cur":-1,"fill":700""", """"top":0"""))
        val s = r.until("open") { r.slot(1, 2) }
        assertEquals(700L, s.at() - e.at()); assertTrue(s, s.has(""""top":1"""))
        r.take(); repeat(100) { r.feed(r.slot(1, 2)) } // held there for 10 s: the strip has gone, and the scroll hold picks nothing
        assertTrue(r.events.toString(), r.events.none { it.state() == "picked" || it.has(""""fill":1000""") })
        assertEquals(1, r.top) // it went on to the last rows, where the strip goes
    }
    @Test fun theUpStripScrollsBackAndAfterAScrollTheWaitStartsWhenTheFingerMovesOntoATile() {
        val r = MenuRig(); r.arms(); r.idle(600); r.feed(r.on(1))
        repeat(60) { r.feed(r.slot(10, 4)) }
        assertEquals(2, r.top) // 11 tiles, 2 across: two rows to scroll; 10 is the last tile
        val t = r.until("open") { r.slot(10, 3) }.let { first -> if (first.has(""""cur":10""")) first else r.reachSlot(10, 3) }
        assertTrue(t, t.has(""""cur":10,"fill":1000"""))
        r.take(); repeat(80) { if (r.events.none { it.has(""""strip":"up"""") }) r.feed(r.slot(10, -1)) }
        repeat(60) { r.feed(r.slot(10, -1)) }
        assertEquals(0, r.top)
    }
    @Test fun aTapOnAnAbsoluteIndexPicksItWhileScrolled() {
        val r = MenuRig(); r.arms(); r.idle(600); r.feed(r.on(1))
        repeat(60) { r.feed(r.slot(1, 4)) }
        assertEquals(2, r.top) // 11 tiles, 2 across: two rows to scroll
        r.g.tap(GameMenu.APPS.indexOf("weather"), r.now)
        assertTrue(r.events.last(), r.events.last().has(""""pick":"weather","via":"tap""""))
    }
    @Test fun gamesOpensTheGamesGridAndBackReturnsAndPointingSettlesAgain() {
        val r = MenuRig().voice(); r.g.tap(GameMenu.APPS.indexOf("games"), r.now)
        val g = r.events.last()
        assertEquals("open", g.state()); assertTrue(g, g.has(""""cur":-1""", """"tiles":["rps","focus","edge","dots","countdown","back"],"top":0"""))
        assertTrue(r.picks.isEmpty()); r.take()
        repeat(6) { r.feed(r.on(1)) } // 600 ms: no pointing
        assertTrue(r.events.toString(), r.events.isEmpty())
        r.g.tap(5, r.now)
        assertTrue(r.events.last(), r.events.last().has(""""tiles":["mood","games","cook""""))
        r.g.tap(GameMenu.APPS.indexOf("games"), r.now); r.g.tap(0, r.now)
        assertEquals("picked", r.events.last().state()); assertTrue(r.events.last().has(""""pick":"rps""""))
    }
    @Test fun gamesCanBePickedByPointingToo() {
        val games = GameMenu.APPS.indexOf("games")
        val r = MenuRig(); r.arms(); r.idle(600)
        r.reach(games); r.take()
        repeat(15) { r.feed(r.on(games)) }
        assertTrue(r.events.toString(), r.events.any { it.state() == "open" && it.has(""""tiles":["rps","focus"""") })
        assertTrue(r.picks.isEmpty())
    }
    @Test fun pickingLifeHubRoutesToUndock() {
        val routes = mutableListOf<String>()
        val g = GameMenu(pick = { name, _ -> routes += pickRoute(name) }, emit = {})
        g.start("voice", 0, true)
        g.tap(GameMenu.APPS.indexOf("lifehub"), 100)
        g.onFrame(emptyList(), 100L + GameMenu.PICK_MS, true, null, true)
        assertEquals(listOf("undock"), routes)
    }
    @Test fun theEngineerTileRoutesToItsTalkNotToACard() = assertEquals("engineer", pickRoute("engineer"))
    @Test fun tappingRussianHandsItToThePick() {
        val got = mutableListOf<String>()
        val g = GameMenu(pick = { name, _ -> got += name }, emit = {})
        g.start("voice", 0, true); g.tap(GameMenu.APPS.indexOf("russian"), 100); g.onFrame(emptyList(), 100L + GameMenu.PICK_MS, true, null, true)
        assertEquals(listOf("russian"), got); assertFalse(g.on)
    }
    @Test fun sidewaysColumnsFollowTheTileCount() {
        assertEquals(listOf(2, 3, 3, 4, 4), listOf(4, 5, 6, 7, 8).map { GameMenu.colsWide(it) })
    }
    @Test fun aGridOfEightIsReachableByPointingTwoAcrossAndFourAcross() {
        for (cols in listOf(2, 4)) for (tile in 0..7) {
            val c = GridCursor(8, cols); var now = 0L
            c.onFrame(tAim(.5f, .5f, 0f, T_POINT).copy(ms = now), now); now += 100
            val dc = tile % cols - 1 % cols; val dr = tile / cols - 1 / cols
            repeat(20) { c.onFrame(tAim(.5f - dc * M_UNIT, .5f + dr * M_UNIT, 0f, T_POINT).copy(ms = now), now); now += 100 }
            assertEquals("$cols across, tile $tile", tile, c.col)
        }
    }
    @Test fun aWideMenuSaysSo() = assertTrue(MenuRig(tall = false).voice().events.single().has(""""tall":false"""))
    private fun middlePick(): Pair<MenuRig, String> {
        val r = MenuRig(); r.games(); repeat(6) { r.feed(r.on(1)) }
        assertTrue(r.events.isEmpty())
        r.feed(r.on(1))
        val e = r.events.single()
        assertEquals("open", e.state()); assertTrue(e, e.has(""""cur":1,"fill":1500""")); assertEquals(600L, e.at())
        return r to r.until("picked") { r.on(1) }
    }
    @Test fun pointingIsIgnoredForSixTenthsThenTheMiddleTileFillsInOnePointFive() {
        val (r, p) = middlePick()
        assertEquals(2100L, p.at()); assertTrue(p, p.has(""""pick":"focus","via":"point"""", """"tip":1.00""", """"path":[1]"""))
        assertEquals("menu", r.clips.last().second)
    }
    @Test fun threeTenthsAfterThePickTheGameStartsAndTheMenuIsGone() {
        val (r, _) = middlePick()
        repeat(3) { r.feed(r.on(1)) }
        assertEquals(listOf("focus" to 2400L), r.picks)
        assertFalse(r.g.on); assertNull(r.g.currentPicture()); assertEquals("picked", r.events.last().state())
    }
    @Test fun aTallMenuFollowsTheFingerDown() {
        val r = MenuRig(); r.pointing()
        val e = r.reach(2); assertTrue(e, e.has(""""cur":2,"fill":1000"""))
        val p = r.until("picked") { r.on(2) }
        assertEquals(1000L, p.at() - e.at()); assertTrue(p, p.has(""""pick":"edge""""))
    }
    @Test fun aWideMenuFollowsTheFingerAcrossMirrored() {
        val r = MenuRig(false); r.pointing(); r.reach(0)
        assertTrue(r.until("picked") { r.on(0) }.has(""""pick":"rps""""))
    }
    @Test fun leavingATileStartsTheWaitAgain() {
        val r = MenuRig(); r.pointing(); r.reach(2); repeat(5) { r.feed(r.on(2)) }
        val t = r.reach(0); val p = r.until("picked") { r.on(0) }
        assertEquals(1000L, p.at() - t.at()); assertTrue(p, p.has(""""pick":"rps""""))
    }
    @Test fun aTapPicksAtOnceAndOnlyOnce() {
        val r = MenuRig().games(); r.g.tap(0, r.now)
        val p = r.events.last()
        assertEquals("picked", p.state()); assertTrue(p, p.has(""""pick":"rps","via":"tap"""")); assertFalse(p, p.has(""""tip""""))
        val n = r.events.size; r.g.tap(2, r.now); assertEquals(n, r.events.size)
        val o = MenuRig().games(); o.g.tap(6, o.now); assertEquals(0, o.events.size)
    }
    @Test fun aGestureOpenedMenuWithNoHandForFifteenSecondsCancelsThenOff() {
        val r = MenuRig(); r.fists(); r.idle(15_100)
        val c = r.events.last(); assertEquals("cancelled", c.state()); assertTrue(c, c.has(""""why":"hand"""")); assertEquals(r.events.first { it.state() == "open" }.at() + 15_000L, c.at())
        r.idle(2300); assertEquals("cancelled", r.events.last().state())
        r.idle(200); val o = r.events.last(); assertEquals("off", o.state()); assertTrue(o, o.has(""""why":"hand"""")); assertFalse(r.g.on)
    }
    @Test fun aMenuOpenedByVoiceOrBackStaysUpWithNoHandForTheWholeMinute() {
        for (by in listOf("voice", "back")) {
            val r = MenuRig(); r.g.start(by, r.now, true); r.idle(59_900)
            assertEquals(by, "open", r.events.last().state())
            r.idle(200); val c = r.events.last(); assertEquals("cancelled", c.state()); assertTrue(c, c.has(""""why":"idle"""")); assertEquals(60_000L, c.at())
        }
    }
    @Test fun aTapStartsTheMinuteAgain() {
        val r = MenuRig().voice(); r.idle(30_000); r.g.tap(99, r.now) // a tap on no tile
        r.idle(59_900); assertEquals("open", r.events.last().state())
        r.idle(200); assertEquals(90_000L, r.events.last().at())
    }
    @Test fun aMenuOpenedByVoiceOrBackIgnoresEveryHandFrame() {
        for (by in listOf("voice", "back")) {
            val r = MenuRig(); r.g.start(by, r.now, true); r.take()
            repeat(80) { r.feed(r.on(1)) } // a pointing hand on a tile, far longer than DWELL_MS
            repeat(40) { r.feed(r.slot(1, 4)) } // on the "More" strip
            repeat(20) { r.feed(tCrossed()) }
            r.fists(2000)
            assertEquals(by, emptyList<String>(), r.events); assertTrue(by, r.picks.isEmpty()); assertTrue(by, r.clips.isEmpty()); assertEquals(by, 0, r.top)
        }
    }
    @Test fun closeWorksInAVoiceOpenedMenu() {
        val r = MenuRig().voice(); r.idle(20_000); r.g.stop("tap", r.now) // Close: MainActivity.stopGame -> FaceWatch.halt -> stop("tap")
        val o = r.events.last(); assertEquals("off", o.state()); assertTrue(o, o.has(""""why":"tap"""")); assertFalse(r.g.on)
    }
    @Test fun handsButNoPickForAMinuteCancels() {
        val r = MenuRig().arms(); repeat(601) { r.feed(listOf(tAim(.5f, .5f, 0f, T_FIST))) }
        val c = r.events.last(); assertEquals("cancelled", c.state()); assertTrue(c, c.has(""""why":"idle"""")); assertEquals(60_000L, c.at())
    }
    @Test fun onlyAPointingHandStartsTheMinuteAgain() {
        val r = MenuRig().arms(); repeat(300) { r.feed(listOf(tAim(.5f, .5f, 0f, T_FIST))) }
        r.feed(r.on(1)) // at 30 000: he points once, then his hand is a fist again
        val c = r.until("cancelled", max = 700) { listOf(tAim(.5f, .5f, 0f, T_FIST)) }
        assertTrue(c, c.has(""""why":"idle"""")); assertEquals(90_000L, c.at())
    }
    @Test fun notAllowedNoStartAndAnOpenMenuGoesOff() {
        val r = MenuRig(); repeat(20) { r.feed(fPair(0, cy = .8f), allowed = false, brow = .45f) }
        assertEquals(emptyList<String>(), r.events)
        r.voice(); r.feed(emptyList(), allowed = false)
        val o = r.events.last(); assertEquals("off", o.state()); assertTrue(o, o.has(""""why":"busy""""))
    }
    @Test fun aStopIsOffThenThreeSecondsWithNoStart() {
        val r = MenuRig().voice(); r.g.stop("tap", r.now); r.take(); r.fists(2900)
        assertEquals(emptyList<String>(), r.events)
        r.fists(1200); val o = r.events.last(); assertEquals("open", o.state()); assertEquals(4000L, o.at())
    }
    @Test fun afterAGameEndsThereAreThreeSecondsWithNoStart() {
        val r = MenuRig(); r.g.rest(0); r.fists(2900)
        assertEquals(emptyList<String>(), r.events)
        r.fists(1200); val o = r.events.last(); assertEquals("open", o.state()); assertEquals(4000L, o.at())
    }
    @Test fun aSecondStartIsIgnoredAndFailCancels() {
        val r = MenuRig().voice().voice(); assertEquals(1, r.events.size)
        r.g.fail(r.now); val c = r.events.last(); assertEquals("cancelled", c.state()); assertTrue(c, c.has(""""why":"camera""""))
    }
    @Test fun aTalkDuringThePulseStartsNoGame() {
        val r = MenuRig().voice(); r.g.tap(1, r.now); r.feed(emptyList(), allowed = false)
        val o = r.events.last(); assertEquals("off", o.state()); assertTrue(o, o.has(""""why":"busy"""")); assertTrue(r.picks.isEmpty())
    }
}

class FeaturesTest {
    @org.junit.Test fun readsTheIdsAndRefusesAnythingElse() {
        org.junit.Assert.assertEquals(setOf("lights", "hoover"), Features.parse("""{"features":["lights","hoover"]}"""))
        org.junit.Assert.assertEquals(emptySet<String>(), Features.parse("""{"features":[]}"""))
        org.junit.Assert.assertNull(Features.parse("""{"error":"not allowed"}"""))
        org.junit.Assert.assertNull(Features.parse(null))
    }
}
