package app.hub.desk

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sign

class PcmTest {
    private fun bytes(vararg s: Int): ByteArray = ByteBuffer.allocate(s.size * 2).order(ByteOrder.LITTLE_ENDIAN).also { b -> s.forEach { b.putShort(it.toShort()) } }.array()
    private fun shorts(b: ByteArray): List<Int> = ShortArray(b.size / 2).also { ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(it) }.map { it.toInt() }

    @Test fun `below half of full scale her voice is exactly 2 point 5 times louder`() {
        assertArrayEquals(intArrayOf(0, 250, -250, 2500, -10000, 16382, -16382), shorts(boost(bytes(0, 100, -100, 1000, -4000, 6553, -6553))).toIntArray())
    }

    @Test fun `above half of full scale the extra is squeezed 12 to 1`() {
        // 20000 * 2.5 = 50000 = 1.5259 of full scale -> 0.5 + 1.0259 / 12 = 0.5855 -> 19185
        assertArrayEquals(intArrayOf(19185, -19185, 21845, -21845), shorts(boost(bytes(20000, -20000, 32767, -32768))).toIntArray())
    }

    @Test fun `louder in is never quieter out, the sign is kept, and nothing passes the 16-bit limit`() {
        val all = IntArray(65536) { it - 32768 }
        val out = shorts(boost(bytes(*all)))
        for (i in all.indices) {
            assertTrue("sign of ${all[i]}", all[i].sign == out[i].sign)
            assertTrue("limit at ${all[i]}", out[i] in -32768..32767)
            if (i > 0) assertTrue("monotonic at ${all[i]}", out[i] >= out[i - 1])
        }
    }

    @Test fun `the input is left as it was, and an odd last byte is dropped`() {
        val src = bytes(100, 200) + byteArrayOf(7)
        val copy = src.copyOf()
        assertArrayEquals(intArrayOf(250, 500), shorts(boost(src)).toIntArray())
        assertArrayEquals(copy, src)
    }

    private fun sine(hz: Double, amp: Double = 8000.0, rate: Int = 24000, n: Int = 1920) = ShortArray(n) { (amp * kotlin.math.sin(2 * Math.PI * hz * it / rate)).toInt().toShort() }

    @Test fun `bands - a low tone is mostly low, a middle tone mostly mid, a high tone mostly high`() {
        val low = bands(sine(200.0), 1920, 24000)
        assertTrue("200 Hz ${low.toList()}", low[0] > low[1] && low[0] > low[2])
        val mid = bands(sine(1000.0), 1920, 24000)
        assertTrue("1000 Hz ${mid.toList()}", mid[1] > mid[0] && mid[1] > mid[2])
        val high = bands(sine(5000.0), 1920, 24000)
        assertTrue("5000 Hz ${high.toList()}", high[2] > high[0] && high[2] > high[1])
    }

    @Test fun `bands - silence is three zeros, and no band passes 1`() {
        assertArrayEquals(floatArrayOf(0f, 0f, 0f), bands(ShortArray(1920), 1920, 24000), 0f)
        assertArrayEquals(floatArrayOf(0f, 0f, 0f), bands(ShortArray(0), 0, 24000), 0f)
        for (v in bands(sine(200.0, amp = 32000.0), 1920, 24000)) assertTrue(v in 0f..1f)
        for (v in bands(sine(5000.0, amp = 32000.0), 1920, 24000)) assertTrue(v in 0f..1f)
    }

    @Test fun `louder - his quiet voice is 4 times louder, a shout is squeezed, never clipped`() {
        assertEquals(160, louder(40, MIC_GAIN))
        assertEquals(-160, louder(-40, MIC_GAIN))
        assertEquals(0, louder(0, MIC_GAIN))
        val top = louder(32767, MIC_GAIN)
        assertTrue("$top", top in 16384..32767 && top < 32767)
        assertTrue(louder(-32768, MIC_GAIN) > -32768)
        assertTrue(louder(20000, MIC_GAIN) > louder(10000, MIC_GAIN)) // still rises past the knee
    }

    @Test fun `hard - the Bluetooth mic is 4 times louder with a plain limit and no knee`() {
        assertEquals(listOf(160, -160, 0, 4000, 32764, 32767, -32768, 32767, -32768), listOf(40, -40, 0, 1000, 8191, 8192, -8192, 20000, -32768).map { hard(it, BT_MIC_GAIN) })
        assertTrue(louder(10000, MIC_GAIN) < hard(10000, BT_MIC_GAIN)) // past louder()'s knee the two differ
    }
}
