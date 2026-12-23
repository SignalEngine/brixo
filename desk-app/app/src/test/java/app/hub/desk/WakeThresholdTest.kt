package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Test

class WakeThresholdTest {
    private fun idle(hey: Float, v1: Float, brixo: Float = 0f) = Wake.firstOver(floatArrayOf(hey, v1, brixo), Wake.IDLE_AT)
    private fun cut(hey: Float, v1: Float, brixo: Float = 0f) = Wake.firstOver(floatArrayOf(hey, v1, brixo), Wake.CUT_AT)

    @Test fun theThresholdsMatchTheModelList() {
        assertEquals(3, WakeService.WAKE_MODELS.size); assertEquals(3, Wake.IDLE_AT.size); assertEquals(3, Wake.CUT_AT.size)
        assertEquals("brixo_v2.onnx", WakeService.WAKE_MODELS[2])
    }
    @Test fun idleWakesOnBrixoAt095() {
        assertEquals(2, idle(0f, 0f, 0.95f))
        assertEquals(-1, idle(0f, 0f, 0.94f)) // radio peaks up to 0.91 at held-out: under the bar
    }
    @Test fun brixoNeverCutsAReply() = assertEquals(-1, cut(0f, 0f, 1f))
    @Test fun idleIgnoresHeyJarvisAndV1() = assertEquals(-1, idle(1f, 1f))
    @Test fun aReplyIsCutByHeyOrV1() {
        assertEquals(0, cut(0.5f, 0f))
        assertEquals(1, cut(0f, 0.5f))
    }
}
