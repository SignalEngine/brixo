package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadsTest {
    private val hub = "https://box.example.ts.net:8443"

    @Test fun `only a Hub design file may be saved`() {
        assertTrue(maySave("$hub/api/part-jobs/3/file/print?n=0", hub))
        assertTrue(maySave("$hub/api/part-jobs/3/file/brief", hub))
        assertFalse(maySave("http://box.example.ts.net:8443/api/part-jobs/3/file/brief", hub))
        assertFalse(maySave("https://other.example.ts.net:8443/api/part-jobs/3/file/brief", hub))
        assertFalse(maySave("https://box.example.ts.net/api/part-jobs/3/file/brief", hub))
        assertFalse(maySave("$hub/api/stack/file/brief", hub))
        assertFalse(maySave("$hub/api/part-jobs/3/talk", hub))
        assertFalse(maySave("$hub/api/part-jobs/file/../../pair", hub))
        assertFalse(maySave("$hub/api/part-jobs/3/file/%2e%2e/%2e%2e/%2e%2e/pair", hub))
        assertFalse(maySave("blob:$hub/123", hub))
    }

    @Test fun `the saved name is a bare 3mf or txt name`() {
        val url = "$hub/api/part-jobs/3/file/print"
        assertEquals("Hook_1.3mf", saveName("attachment; filename=\"Hook_1.3mf\"", url))
        assertEquals("brief.txt", saveName("attachment; filename=brief.txt", url))
        assertEquals("x.3mf", saveName("attachment; filename=\"../../x.3mf\"", url))
        assertEquals("x.3mf", saveName("attachment; filename=\"a\\x.3mf\"", url))
        assertEquals("y.txt", saveName(null, "$hub/api/part-jobs/3/file/y.txt?n=0"))
        assertNull(saveName(null, url))
        assertNull(saveName("attachment; filename=\"run.apk\"", url))
        assertNull(saveName("attachment; filename=\".3mf\"", url))
        assertNull(saveName("attachment; filename=\"${"a".repeat(77)}.3mf\"", url))
        assertEquals(80, saveName("attachment; filename=\"${"a".repeat(76)}.3mf\"", url)!!.length)
    }
}
