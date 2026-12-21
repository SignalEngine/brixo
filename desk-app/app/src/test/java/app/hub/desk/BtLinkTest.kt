package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BtLinkTest {
    @Test fun `the link is up as soon as Android reports the Bluetooth device as the call device`() {
        assertEquals(BtLink.Step.UP, BtLink.step(7, 7, 0))
        assertEquals(BtLink.Step.UP, BtLink.step(7, 7, 9000)) // up wins over the time limit
        assertEquals(BtLink.Step.UP, BtLink.step(26, 26, 1200))
    }

    @Test fun `it waits up to 2500 ms, then gives up`() {
        assertEquals(BtLink.Step.WAIT, BtLink.step(2, 7, 0))      // still the phone loudspeaker
        assertEquals(BtLink.Step.WAIT, BtLink.step(null, 7, 2499))
        assertEquals(BtLink.Step.GIVE_UP, BtLink.step(2, 7, 2500))
        assertEquals(BtLink.Step.GIVE_UP, BtLink.step(null, 7, 4000))
        assertEquals(BtLink.Step.WAIT, BtLink.step(7, 26, 100))   // another Bluetooth device is not the one asked for
    }

    @Test fun `the mic moves over only when he is not mid-sentence`() {
        assertTrue(BtLink.swapNow("thinking")); assertTrue(BtLink.swapNow("speaking"))
        for (s in listOf("listening", "waiting", "nothing", "error", "offline")) assertFalse(s, BtLink.swapNow(s))
    }

    @Test fun `the face line shows only during a talk, and never over the quiet badge`() {
        for (s in listOf("listening", "thinking", "speaking")) { assertEquals("speaker mic", BtLink.hint("speaker mic", s, false)); assertEquals("phone mic", BtLink.hint("phone mic", s, false)) }
        for (s in listOf("waiting", "nothing", "error", "offline")) assertNull(BtLink.hint("speaker mic", s, false))
        assertNull(BtLink.hint("speaker mic", "speaking", true))
        assertNull(BtLink.hint(null, "listening", false))
    }
}
