package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class PhoneToolsTest {
    @Test fun `every name the settings page sends opens a screen, and nothing else does`() {
        val sent = Regex("tool: '([a-z-]+)'").findAll(File("../../hub/web/src/settings/table.ts").readText()).map { it.groupValues[1] }.toList()
        assertEquals(listOf("alerts", "learn-face", "teach", "mic-test", "face-style"), sent)
        val manifest = File("src/main/AndroidManifest.xml").readText()
        for (n in sent) assertTrue(n, "android:name=\".${phoneTool(n)!!.simpleName}\"" in manifest)
        for (n in listOf("", "pair", "MainActivity", "app.hub.desk.PairActivity")) assertNull(n, phoneTool(n))
    }
}
