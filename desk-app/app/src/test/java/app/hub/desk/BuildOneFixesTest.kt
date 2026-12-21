package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Build 1 fix round, phone items 15-19.
class BuildOneFixesTest {
    // FIX15
    @Test fun `the features request says it is from the same origin`() {
        val req = Features.request("https://hub.example:8443")
        assertEquals("https://hub.example:8443/api/desk/features", req.url.toString())
        assertEquals("same-origin", req.header("Sec-Fetch-Site"))
    }

    @Test fun `opening the menu asks for a fresh feature list`() {
        var asked = 0
        Features.onMenuOpen = { asked++ }
        try { Features.menuOpened(); Features.menuOpened() } finally { Features.onMenuOpen = null }
        assertEquals(2, asked)
        Features.menuOpened() // nothing set: no crash
    }

    // FIX16
    @Test fun `a test in progress keeps the model free call from opening the mic`() {
        assertTrue(ModelFreePolicy.startMicOnCall(modelFree = true, readerOpen = false, muted = false, testing = false))
        assertFalse(ModelFreePolicy.startMicOnCall(modelFree = true, readerOpen = false, muted = false, testing = true))
        assertFalse(ModelFreePolicy.startMicOnCall(modelFree = true, readerOpen = true, muted = false, testing = false))
        assertFalse(ModelFreePolicy.startMicOnCall(modelFree = true, readerOpen = false, muted = true, testing = false))
        assertFalse(ModelFreePolicy.startMicOnCall(modelFree = false, readerOpen = false, muted = false, testing = false))
    }

    // FIX17
    @Test fun `a camera callback from an older start is dropped`() {
        assertTrue(ModelFreePolicy.cameraCallbackLive(destroyed = false, bound = false, started = 3, current = 3))
        assertFalse(ModelFreePolicy.cameraCallbackLive(destroyed = false, bound = false, started = 3, current = 4))
        assertFalse(ModelFreePolicy.cameraCallbackLive(destroyed = true, bound = false, started = 3, current = 3))
        assertFalse(ModelFreePolicy.cameraCallbackLive(destroyed = false, bound = true, started = 3, current = 3))
    }

    // FIX19
    @Test fun `a late reader of the hub address gets null, not a crash, once the pairing is gone`() {
        if (BuildConfig.BRIXO_PAIRING_PREVIEW) {
            assertNull(Server.urlOrNull)
            assertNull(TalkSocket.hubOrNull)
        } else {
            assertEquals(BuildConfig.DEFAULT_HUB, Server.urlOrNull)
            assertEquals(BuildConfig.DEFAULT_HUB, TalkSocket.hubOrNull)
        }
    }
}
