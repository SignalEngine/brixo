package app.hub.desk

import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sign
import kotlin.math.sqrt

// Her voice 2.5 times louder, as talkClient.ts plays it, with a soft limit in place of the browser's compressor (-6 dB, 12:1):
// past half of full scale, the extra is squeezed 12 to 1. The loudest input lands at about two thirds of full scale, so nothing clips or wraps.
const val VOICE_GAIN = 2.5f
private const val FULL = 32768f
private const val KNEE = 0.5f
private const val RATIO = 12f

// 16-bit little-endian mono in, a new array out.
fun boost(pcm: ByteArray): ByteArray {
    val out = ByteArray(pcm.size - pcm.size % 2)
    for (i in out.indices step 2) {
        val s = (pcm[i].toInt() and 0xff) or (pcm[i + 1].toInt() shl 8) // signed 16-bit
        val v = louder(s, VOICE_GAIN)
        out[i] = v.toByte(); out[i + 1] = (v shr 8).toByte()
    }
    return out
}

// His voice 4 times louder before it goes to Hub: the phone's call mode sends it very quiet (speech RMS about 40 of 32768 on 16 Nov),
// and a quiet "stop" over her voice was missed. Same soft limit as hers, so a shout does not clip.
const val MIC_GAIN = 4f

// One signed 16-bit sample times g, past half of full scale squeezed 12 to 1.
fun louder(s: Int, g: Float): Int {
    val x = s * g / FULL
    val y = if (abs(x) > KNEE) sign(x) * (KNEE + (abs(x) - KNEE) / RATIO) else x
    return (y * FULL).toInt().coerceIn(-32768, 32767)
}

// The Bluetooth speaker's own mic: 4 times louder with a plain limit at full scale, no soft knee. On the three recorded runs (16 Nov) Flux heard
// 8 of 9 stops this way and 7 of 9 through louder(): his voice is already small on the call link, and the knee squeezes its peaks.
const val BT_MIC_GAIN = 4f
fun hard(s: Int, g: Float): Int = (s * g).toInt().coerceIn(-32768, 32767)

// Her voice in three bands, for the face's mouth shape: [low, mid, high], each an RMS against 8000 capped at 1 (the same scale as the level).
// low = one-pole low-pass at 500 Hz, high = one-pole high-pass at 2000 Hz, mid = what is left of the total.
fun bands(s: ShortArray, n: Int, rate: Int): FloatArray {
    if (n == 0) return floatArrayOf(0f, 0f, 0f)
    val dt = 1.0 / rate
    val rcLow = 1.0 / (2 * Math.PI * 500.0)
    val rcHigh = 1.0 / (2 * Math.PI * 2000.0)
    val a = dt / (rcLow + dt)
    val b = rcHigh / (rcHigh + dt)
    var lo = 0.0; var hi = 0.0; var prev = 0.0
    var sumAll = 0.0; var sumLo = 0.0; var sumHi = 0.0
    for (i in 0 until n) {
        val x = s[i].toDouble()
        lo += a * (x - lo)
        hi = b * (hi + x - prev)
        prev = x
        sumAll += x * x; sumLo += lo * lo; sumHi += hi * hi
    }
    val mid = maxOf(0.0, sumAll - sumLo - sumHi)
    fun level(sum: Double) = min(1.0, sqrt(sum / n) / 8000.0).toFloat()
    return floatArrayOf(level(sumLo), level(mid), level(sumHi))
}
