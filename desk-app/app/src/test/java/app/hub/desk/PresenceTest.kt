package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PresenceTest {
    @Test fun `a face is reported at most once every 2 s`() {
        val p = Presence()
        assertEquals(PresenceEvent.Seen(0.2f), p.onFrame(0.2f, 0))
        assertNull(p.onFrame(0.3f, 500))
        assertNull(p.onFrame(0.3f, 1999))
        assertEquals(PresenceEvent.Seen(-0.4f), p.onFrame(-0.4f, 2100))
    }

    @Test fun `no face from the start - away once, after 2 minutes`() {
        val p = Presence()
        assertNull(p.onFrame(null, 0))
        assertNull(p.onFrame(null, 119_999))
        assertEquals(PresenceEvent.Away, p.onFrame(null, 120_000))
        assertNull(p.onFrame(null, 121_000))
        assertNull(p.onFrame(null, 599_999)) // dim comes at 10 min (its own test)
    }

    @Test fun `away counts from the last time a face was seen`() {
        val p = Presence()
        p.onFrame(0f, 0)
        assertNull(p.onFrame(null, 1000))
        p.onFrame(0f, 100_000)
        assertNull(p.onFrame(null, 219_999))
        assertEquals(PresenceEvent.Away, p.onFrame(null, 220_000))
    }

    @Test fun `a face after away is seen at once, and away can happen again`() {
        val p = Presence(awayMs = 1000)
        assertNull(p.onFrame(null, 0))
        assertEquals(PresenceEvent.Away, p.onFrame(null, 1000))
        assertEquals(PresenceEvent.Seen(0f), p.onFrame(0f, 1001))
        assertEquals(PresenceEvent.Away, p.onFrame(null, 2001))
    }

    @Test fun `nobody for 10 min - dim once, after away`() {
        val p = Presence()
        p.onFrame(0f, 0)
        assertEquals(PresenceEvent.Away, p.onFrame(null, 120_000))
        assertNull(p.onFrame(null, 599_999))
        assertEquals(PresenceEvent.Dim, p.onFrame(null, 600_000))
        assertNull(p.onFrame(null, 601_000))
        assertNull(p.onFrame(null, 5_000_000))
    }

    @Test fun `while dim a movement wakes him, but not in the first 3 s`() {
        val p = Presence(awayMs = 1000, dimMs = 2000)
        p.onFrame(null, 0); p.onFrame(null, 1000)
        assertEquals(PresenceEvent.Dim, p.onFrame(null, 2000))
        assertNull(p.onFrame(null, 4999, moved = true)) // the screen dimming changed the light
        assertEquals(PresenceEvent.Wake, p.onFrame(null, 5000, moved = true))
        assertNull(p.onFrame(null, 6000, moved = true)) // awake now: movement alone does nothing
    }

    @Test fun `a face wakes him at once, then is seen on the next frame`() {
        val p = Presence(awayMs = 1000, dimMs = 2000)
        p.onFrame(null, 0); p.onFrame(null, 1000); p.onFrame(null, 2000)
        assertEquals(PresenceEvent.Wake, p.onFrame(0.5f, 2001))
        assertEquals(PresenceEvent.Seen(0.5f), p.onFrame(0.5f, 3001))
    }

    @Test fun `after a movement wake with nobody there, he dims again`() {
        val p = Presence(awayMs = 1000, dimMs = 2000)
        p.onFrame(null, 0); p.onFrame(null, 1000); p.onFrame(null, 2000)
        assertEquals(PresenceEvent.Wake, p.onFrame(null, 6000, moved = true))
        assertNull(p.onFrame(null, 7999))
        assertEquals(PresenceEvent.Dim, p.onFrame(null, 8000))
    }

    @Test fun `movement while awake does not stop away or dim`() {
        val p = Presence(awayMs = 1000, dimMs = 2000)
        assertNull(p.onFrame(null, 0, moved = true))
        assertEquals(PresenceEvent.Away, p.onFrame(null, 1000, moved = true))
        assertEquals(PresenceEvent.Dim, p.onFrame(null, 2000, moved = true))
    }
}
