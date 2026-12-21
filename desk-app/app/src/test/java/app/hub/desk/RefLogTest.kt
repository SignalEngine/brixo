package app.hub.desk

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class RefLogTest {
    private val bytes = ByteArray(10) { it.toByte() }

    @Test fun onlyTheAcceptedBytesAreKeptInOrder() {
        val r = RefLog()
        r.append(bytes, 2, 4); r.write(1, 2)
        r.append(bytes, 0, 2); r.write(3, 4)
        r.append(bytes, 4, 0)
        assertArrayEquals(byteArrayOf(2, 3, 4, 5, 0, 1), r.pcm())
        assertEquals(listOf(listOf(1L, 2L, 2L), listOf(3L, 4L, 3L)), r.json()["writes"])
        assertEquals(false, r.json()["refTruncated"])
    }

    @Test fun stopsAtTheCapAndSaysSo() {
        val r = RefLog(maxBytes = 8)
        r.append(bytes, 0, 8)
        assertEquals("exactly full is not truncated", false, r.json()["refTruncated"])
        r.append(bytes, 0, 4); r.write(1, 2)
        assertEquals(8, r.pcm().size)
        assertEquals(true, r.json()["refTruncated"])
        assertEquals("frames still count past the cap", listOf(listOf(1L, 2L, 6L)), r.json()["writes"])
        val half = RefLog(maxBytes = 6)
        half.append(bytes, 0, 10)
        assertArrayEquals(bytes.copyOf(6), half.pcm())
        assertEquals(true, half.json()["refTruncated"])
    }

    @Test fun theDefaultCapIsTwentySecondsAt24k() {
        val r = RefLog()
        val chunk = ByteArray(100_000)
        repeat(10) { r.append(chunk, 0, chunk.size) }
        assertEquals(960_000, r.pcm().size)
    }

    @Test fun aNegativeReturnEndsTheLog() {
        val r = RefLog()
        r.append(bytes, 0, 4)
        r.append(bytes, 0, -3); r.write(1, 2)
        r.append(bytes, 4, 4); r.write(3, 4)
        assertArrayEquals(bytes.copyOf(4), r.pcm())
        assertFalse("no write entry after the end", r.json().containsKey("writes"))
    }

    @Test fun eachSeriesKeepsAtMost400Entries() {
        val r = RefLog()
        repeat(450) { val i = it.toLong(); r.write(i, i); r.trackTs(i, i + 1, i + 2); r.micTs(i, i + 3, i + 4) }
        for (k in listOf("writes", "trackTs", "micTs")) assertEquals(k, 400, (r.json()[k] as List<*>).size)
        assertEquals(listOf(399L, 400L, 401L), (r.json()["trackTs"] as List<*>).last())
        assertEquals(listOf(0L, 3L, 4L), (r.json()["micTs"] as List<*>).first())
    }

    @Test fun theSnapshotDoesNotChangeLater() {
        val r = RefLog()
        r.trackTs(1, 2, 3)
        val snap = r.json()["trackTs"] as List<*>
        r.trackTs(4, 5, 6)
        assertEquals(1, snap.size)
    }
}
