package app.hub.desk

// A wake word that nearly fired: the score rose above FLOOR, then fell back without a wake. One row per rise, at most one per GAP_MS,
// so THRESHOLD (and jarvis_v1) can be tuned from his real voice at the desk. Numbers only: no audio, no words. Pure Kotlin, JVM tested.
class WakeNear(private val floor: Float = FLOOR, private val gapMs: Long = GAP_MS) {
    data class Near(val peak: Float, val model: Int, val rms: Int)
    private var peak = 0f; private var model = 0; private var rms = 0
    private var sent = Long.MIN_VALUE / 2
    private val power = DoubleArray(RMS_FRAMES); private var at = 0

    // One 80 ms frame: its best score, which model gave it, the frame's samples, the clock. A row when a rise has just ended.
    fun feed(score: Float, by: Int, frame: ShortArray, now: Long): Near? {
        var s = 0.0; for (v in frame) s += v.toDouble() * v; power[at] = s / frame.size; at = (at + 1) % RMS_FRAMES
        if (score > floor) {
            if (score > peak) { peak = score; model = by; rms = Math.sqrt(power.average()).toInt() }
            return null
        }
        if (peak == 0f) return null
        val near = Near(peak, model, rms); peak = 0f
        if (now - sent < gapMs) return null
        sent = now; return near
    }

    // The wake word fired (logged as the talk's wakeScore), or the detector was paused: this rise is not a near miss.
    fun reset() { peak = 0f }

    companion object { const val FLOOR = 0.1f; const val GAP_MS = 2000L; const val RMS_FRAMES = 12 } // 12 x 80 ms ≈ the last 1 s
}
