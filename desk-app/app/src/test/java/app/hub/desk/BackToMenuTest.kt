package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

// The Menu button (FaceWatch.toMenu): every game is stopped with "menu", then the menu opens by "back" at once. FaceWatch needs Android,
// so this drives the same two calls on each real game and the real menu.
class BackToMenuTest {
    private fun check(name: String, start: (Long) -> Unit, stop: (String, Long) -> Unit, on: () -> Boolean) {
        val events = mutableListOf<String>(); val menu = GameMenu(emit = { events += it })
        start(0); assertTrue(name, on())
        stop("menu", 100); menu.stop("menu", 100); menu.rest(100) // the 3 s rest that follows a stop must not hold the menu back
        menu.start("back", 100, true)
        assertTrue(name, !on()); assertTrue(name, menu.on)
        assertEquals(name, 1, events.size); assertTrue(name, events.single().contains(""""state":"open"""")); assertTrue(name, events.single().contains(""""by":"back""""))
    }

    @Test fun fromEveryGame() {
        RpsGame(emit = {}).let { g -> check("rps", { g.start("menu", it) }, g::stop) { g.on } }
        TttGame(emit = {}).let { g -> check("ttt", { g.start("menu", it) }, g::stop) { g.on } }
        FocusGame(emit = {}).let { g -> check("focus", { g.start("menu", it) }, g::stop) { g.on } }
        CopyGame(emit = {}).let { g -> check("copy", { g.start("menu", it) }, g::stop) { g.on } }
        EdgeGame(emit = {}).let { g -> check("edge", { g.start("menu", it) }, g::stop) { g.on } }
        DotsGame(emit = {}).let { g -> check("dots", { g.start("menu", it) }, g::stop) { g.on } }
        CountdownGame(emit = {}).let { g -> check("countdown", { g.start("menu", it) }, g::stop) { g.on } }
    }
}
