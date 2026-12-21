package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Test

class WakeThresholdTest {
    private fun idle(hey: Float, v1: Float, v2: Float, brixo: Float = 0f) = Wake.firstOver(floatArrayOf(hey, v1, v2, brixo), Wake.IDLE_AT)
    private fun cut(hey: Float, v1: Float, v2: Float, brixo: Float = 0f) = Wake.firstOver(floatArrayOf(hey, v1, v2, brixo), Wake.CUT_AT)

    @Test fun theThresholdsMatchTheModelList() {
        assertEquals(4, WakeService.WAKE_MODELS.size); assertEquals(4, Wake.IDLE_AT.size); assertEquals(4, Wake.CUT_AT.size)
        assertEquals("jarvis_v2.onnx", WakeService.WAKE_MODELS[2]); assertEquals("brixo_v2.onnx", WakeService.WAKE_MODELS[3])
    }
    @Test fun idleWakesOnBrixoAt095() {
        assertEquals(3, idle(0f, 0f, 0f, 0.95f))
        assertEquals(-1, idle(0f, 0f, 0f, 0.94f)) // radio peaks up to 0.91 at held-out: under the bar
    }
    @Test fun brixoNeverCutsAReply() = assertEquals(-1, cut(0f, 0f, 0f, 1f))
    @Test fun idleIgnoresHeyJarvisAndV1V2() {
        assertEquals(-1, idle(1f, 1f, 1f))
        assertEquals(-1, idle(0.14f, 0f, 0.97f)) // 11-19 TV speech: v2 0.97, hey 0.14 must not wake him
    }
    @Test fun idleIgnoresV1() = assertEquals(-1, idle(0f, 0.99f, 0f))
    @Test fun aReplyIsCutByHeyOrV1AsBeforeNeverByV2() {
        assertEquals(0, cut(0.5f, 0f, 0f))
        assertEquals(1, cut(0f, 0.5f, 0f))
        assertEquals(-1, cut(0.01f, 0f, 1.0f)) // the 11-16 sentence v2 scored 1.00 on must not cut him off
    }
}
