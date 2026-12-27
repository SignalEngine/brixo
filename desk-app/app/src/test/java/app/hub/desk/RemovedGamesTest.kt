package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// Noughts and crosses and Copy Me came off the menu on 2026-11-24 (their code goes in the prune build): nothing in the app may start them.
// Reads the sources; the numbers go to build/removed-games.txt.
class RemovedGamesTest {
    private val dir = File("src/main/java/app/hub/desk")
    private val files = dir.listFiles { f -> f.name.endsWith(".kt") }!!.toList()
    private fun src(name: String) = File(dir, name).readText()

    @Test fun noTileAndNoStartCallForTheRemovedGames() {
        assertTrue(files.size > 10)
        assertEquals(listOf("rps", "focus", "edge", "dots", "countdown", "back"), GameMenu.GAMES)
        assertEquals(listOf("mood", "games", "cook", "engineer", "russian", "weather", "water", "heaters", "hoover", "reminders", "shopping", "lifehub"), GameMenu.APPS)
        val calls = files.sumOf { f -> Regex("""\b(ttt|copy)\.start\(""").findAll(f.readText()).count() }
        assertEquals(0, calls)
        assertFalse(src("MainActivity.kt").contains("name == \"ttt\"")); assertFalse(src("MainActivity.kt").contains("name == \"copy\""))
        assertTrue(src("FaceWatch.kt").contains("name !in GameMenu.GAMES"))
        File("build").mkdirs(); File("build/removed-games.txt").writeText("tiles ${(GameMenu.APPS + GameMenu.GAMES).joinToString(",")}; start calls for ttt/copy: $calls\n")
    }
}
