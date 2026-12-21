package app.hub.desk

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OwnNameTest {
    @Test fun `nothing queued - not playing`() { assertFalse(OwnName().playing(0, 0)) }

    @Test fun `a clause without the name never counts`() {
        val o = OwnName(); o.onClause(0, "The weather is sunny.")
        assertFalse(o.playing(1_000, 48_000))
    }

    @Test fun `while a clause that names him plays, and 1500 ms after it, it counts`() {
        val o = OwnName()
        o.onClause(0, "Hello."); o.onClause(24_000, "Jarvis here, as ever."); o.onClause(72_000, "More soon.")
        assertFalse(o.playing(23_999, 96_000))
        assertTrue(o.playing(24_000, 96_000))
        assertTrue(o.playing(72_000 + OwnName.TAIL, 96_000))
        assertFalse(o.playing(72_000 + OwnName.TAIL + 1, 96_000))
    }

    @Test fun `the last clause ends where the queue ends`() {
        val o = OwnName(); o.onClause(0, "I am Jarvis.")
        assertTrue(o.playing(48_000 + OwnName.TAIL, 48_000))
        assertFalse(o.playing(48_000 + OwnName.TAIL + 1, 48_000))
    }

    @Test fun `the words the wake model also fires on count, in any case`() {
        val a = OwnName(); a.onClause(0, "SERVICE was slow today.")
        val b = OwnName(); b.onClause(0, "Jarrod and Travis rang.")
        assertTrue(a.playing(0, 24_000)); assertTrue(b.playing(0, 24_000))
    }

    @Test fun `a clause that says Brixo is named`() {
        val o = OwnName(); o.onClause(0, "Say Brixo, talk mode")
        assertTrue(o.playing(0, 24_000))
    }

    @Test fun `clear forgets`() {
        val o = OwnName(); o.onClause(0, "Jarvis."); o.clear()
        assertFalse(o.playing(0, 24_000))
    }
}
