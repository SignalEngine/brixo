package app.hub.desk

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceCutTest {
    @Test fun `not dropping until a cut`() { assertFalse(VoiceCut().dropping) }

    @Test fun `a late clause of the cut turn keeps dropping, its flush ends it`() {
        val v = VoiceCut(); v.cut(3); v.onClause(3)
        assertTrue(v.dropping)
        v.onFlush(3)
        assertFalse(v.dropping)
    }

    @Test fun `a flush for another turn changes nothing, a newer turn's clause ends it`() {
        val v = VoiceCut(); v.cut(3); v.onFlush(2)
        assertTrue(v.dropping)
        v.onClause(4)
        assertFalse(v.dropping)
    }

    @Test fun `clear ends it`() { val v = VoiceCut(); v.cut(3); v.clear(); assertFalse(v.dropping) }
}
