package app.hub.desk

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ShortcutsTest {
    // Android shows at most 5 static shortcuts; a 6th is dropped without a message.
    @Test fun `at most 5 static shortcuts, and pair is one of them`() {
        val ids = Regex("android:shortcutId=\"([^\"]+)\"").findAll(File("src/main/res/xml/shortcuts.xml").readText()).map { it.groupValues[1] }.toList()
        assertTrue(ids.toString(), ids.size <= 5)
        assertTrue(ids.toString(), "pair" in ids)
    }
}
