package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VisemeQueueTest {
    private val lead = VISEME_LEAD_MS * 24L // samples

    @Test fun `a shape shows VISEME_LEAD_MS before its sample plays, not sooner`() {
        val q = VisemeQueue(); q.add(24_000, "o")
        assertNull(q.next(24_000 - lead - 1, 0))
        assertEquals("o", q.next(24_000 - lead, 40))
        assertNull(q.next(30_000, 80)) // sent once
    }

    @Test fun `of several due shapes the latest one shows`() {
        val q = VisemeQueue(); q.add(0, "ai"); q.add(100, "e"); q.add(200, "o")
        assertEquals("o", q.next(1000, 0))
    }

    @Test fun `a due lip close is never skipped and is held 60 ms`() {
        val q = VisemeQueue(); q.add(0, "ai"); q.add(100, "mbp"); q.add(200, "o")
        assertEquals("mbp", q.next(1000, 0))
        assertNull(q.next(2000, 40)) // still held
        assertEquals("o", q.next(2000, 60))
    }

    @Test fun `the same shape again is not sent twice`() {
        val q = VisemeQueue(); q.add(0, "mbp"); q.add(5000, "mbp")
        assertEquals("mbp", q.next(0, 0))
        assertNull(q.next(6000, 100))
    }

    @Test fun `clear drops what is waiting and forgets the last shape`() {
        val q = VisemeQueue(); q.add(0, "o"); assertEquals("o", q.next(0, 0))
        q.add(100, "e"); q.clear()
        assertNull(q.next(10_000, 100))
        q.add(0, "o"); assertEquals("o", q.next(0, 200))
    }
}
