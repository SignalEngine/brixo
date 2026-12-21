package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WakeNearTest {
    private val loud = ShortArray(1280) { 1000 }
    private val quiet = ShortArray(1280)

    @Test fun aRiseThatFallsBackGivesOneRowWithItsPeakAndModel() {
        val w = WakeNear()
        assertNull(w.feed(0.05f, 0, quiet, 0))
        assertNull(w.feed(0.2f, 0, loud, 80))
        assertNull(w.feed(0.4f, 1, loud, 160))
        assertNull(w.feed(0.3f, 0, loud, 240))
        val n = w.feed(0.02f, 0, quiet, 320)!!
        assertEquals(0.4f, n.peak); assertEquals(1, n.model)
        assertEquals((1000 * Math.sqrt(2.0 / 12)).toInt(), n.rms) // 2 loud frames of the last 12 at the peak
        assertNull(w.feed(0.01f, 0, quiet, 400)) // still low: nothing more
    }

    @Test fun atMostOneRowPerTwoSeconds() {
        val w = WakeNear()
        w.feed(0.3f, 0, loud, 0); assertEquals(0.3f, w.feed(0f, 0, quiet, 80)!!.peak)
        w.feed(0.5f, 0, loud, 1000); assertNull(w.feed(0f, 0, quiet, 1080))
        w.feed(0.2f, 1, loud, 2100); assertEquals(0.2f, w.feed(0f, 0, quiet, 2180)!!.peak)
    }

    @Test fun belowTheFloorOrAResetRiseIsNoRow() {
        val w = WakeNear()
        assertNull(w.feed(0.1f, 0, loud, 0)); assertNull(w.feed(0f, 0, quiet, 80))
        w.feed(0.6f, 0, loud, 160); w.reset(); assertNull(w.feed(0f, 0, quiet, 240))
    }
}
