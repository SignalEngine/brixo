package app.hub.desk

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MotionTest {
    private val w = 64; private val h = 48
    private fun flat(v: Int) = IntArray(w * h) { (0xff shl 24) or (v shl 16) or (v shl 8) or v }
    private fun withBlock(base: Int, block: Int) = flat(base).also { px ->
        for (y in 0 until 16) for (x in 0 until 16) px[y * w + x] = (0xff shl 24) or (block shl 16) or (block shl 8) or block
    }

    @Test fun `the first frame is never movement`() { assertFalse(Motion().moved(flat(100), w, h)) }

    @Test fun `the same frame twice is not movement`() {
        val m = Motion(); m.moved(flat(100), w, h)
        assertFalse(m.moved(flat(100), w, h))
    }

    @Test fun `the whole frame getting darker is not movement`() {
        val m = Motion(); m.moved(flat(120), w, h)
        assertFalse(m.moved(flat(40), w, h)) // the screen dimmed or the camera changed exposure
    }

    @Test fun `a person-sized change is movement`() {
        val m = Motion(); m.moved(flat(100), w, h)
        assertTrue(m.moved(withBlock(100, 200), w, h)) // a quarter by a third of the frame: 16 of 192 cells
    }

    @Test fun `camera noise is not movement`() {
        val m = Motion(); m.moved(flat(100), w, h)
        assertFalse(m.moved(withBlock(100, 110), w, h))
    }
}
