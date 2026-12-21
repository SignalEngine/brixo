package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingPreviewTest {
    private val saved = Pairing("https://laptop.example:8443", "a".repeat(64))
    private val old = Pairing("https://old.example:8443", "b".repeat(64))

    @Test fun `preview routes a clean launch to pairing and a saved install to hub`() {
        assertEquals(StartupRoute.PAIR, startupRoute(preview = true, pairing = null))
        assertEquals(StartupRoute.HUB, startupRoute(preview = true, pairing = saved))
        assertEquals(StartupRoute.HUB, startupRoute(preview = false, pairing = null))
        assertEquals(StartupRoute.HUB, startupRoute(preview = false, pairing = saved))
    }

    @Test fun `first network address is unavailable until preview pairing`() {
        assertEquals(null, hubAddress(preview = true, pairing = null, defaultAddress = "https://private.example:8443"))
        assertEquals(saved.url, hubAddress(preview = true, pairing = saved, defaultAddress = "https://private.example:8443"))
        assertEquals("https://private.example:8443", hubAddress(preview = false, pairing = null, defaultAddress = "https://private.example:8443"))
    }

    @Test fun `boot and background service start are gated only for unpaired preview`() {
        assertFalse(wakeMayStart(preview = true, pairing = null))
        assertTrue(wakeMayStart(preview = true, pairing = saved))
        assertTrue(wakeMayStart(preview = false, pairing = null))
        assertTrue(wakeMayStart(preview = false, pairing = saved))
    }

    @Test fun `only a current revoked pairing may be cleared`() {
        assertTrue(recoveryMayClear(old, old, PairResult.REFUSED))
        assertFalse(recoveryMayClear(old, old, PairResult.UNREACHABLE))
        assertFalse(recoveryMayClear(old, old, PairResult.PAIRED))
        assertFalse(recoveryMayClear(saved, old, PairResult.REFUSED))
        assertFalse(recoveryMayClear(null, old, PairResult.REFUSED))
    }
}
