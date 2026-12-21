package app.hub.desk

import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test

// Robin's phone is unpaired: it must keep talking to his own Hub with no auth header.
class PairDefaultTest {
    private val token = "ab".repeat(32)

    @Test fun `no pairing means the old hub address`() {
        if (BuildConfig.BRIXO_PAIRING_PREVIEW) {
            assertFalse(Server.ready())
            try {
                Server.url
                fail("preview must not provide a Hub address before pairing")
            } catch (_: IllegalStateException) { }
        } else {
            assertEquals(BuildConfig.DEFAULT_HUB, Server.url)
            assertEquals("${BuildConfig.DEFAULT_HUB}/?desk=1", MainActivity.FACE)
            if (BuildConfig.DEFAULT_HUB == "https://127.0.0.1:8790") assertEquals("https://127.0.0.1:8790", Server.url)
        }
    }

    @Test fun `an unpaired request is left unchanged`() {
        val req = Request.Builder().url("https://127.0.0.1:8790/api/desk/status").build()
        val out = Server.sign(req, null)
        assertEquals(req, out)
        assertNull(out.header("Authorization"))
    }

    @Test fun `the setup page link gives port 8443 and the token`() {
        val p = PairLink.parse("brixo://pair?url=https%3A%2F%2Fstack-box.example.invalid%3A8443&token=" + "a".repeat(64))!!
        assertEquals("https://stack-box.example.invalid:8443", p.url)
        assertEquals("a".repeat(64), p.token)
    }

    @Test fun `a paired request to a third-party host is left unchanged`() {
        val home = Pairing("https://stack-box.example.invalid:8443", token)
        val req = Request.Builder().url("https://evil.example/").build()
        assertNull(Server.sign(req, home).header("Authorization"))
    }
}
