package app.hub.desk

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.nio.FloatBuffer

// openWakeWord (v0.5.1 models) on ONNX Runtime, the same streaming steps as openwakeword/utils.py:
// 80 ms of 16 kHz audio -> 8 mel frames -> one 96-number embedding of the last 76 mel frames -> the wake model scores the last 16 embeddings.
// Several wake models share one mel + embedding stream. Each feed passes one threshold per model (OFF = that model is not run);
// the score is the highest of the models run, and fired is the first model at or over its own threshold. A new wake word is a new model file. No Android imports, so it also runs on a desktop JVM.
class Wake(mel: ByteArray, embedding: ByteArray, vararg words: ByteArray) : AutoCloseable {
    private val env = OrtEnvironment.getEnvironment()
    private val melModel = env.createSession(mel)
    private val embModel = env.createSession(embedding)
    private val wordModels = words.map { env.createSession(it) }

    private val tail = FloatArray(MEL_OVERLAP)            // the 30 ms of audio before this frame
    private val mels = FloatArray(EMB_MELS * MEL_BINS)    // the last 76 mel frames, oldest first
    private var melCount = 0
    private val embs = FloatArray(WORD_EMBS * EMB_SIZE)   // the last 16 embeddings, oldest first
    private var embCount = 0

    var lastModel = 0 // which word model gave the last score (index into the models passed in)
        private set
    var fired = -1    // the model at or over its threshold on the last feed, -1: none
        private set
    var firedScore = 0f // that model's own score (the logged wake score)
        private set

    // Forget everything heard so far (the detector was paused: old audio must not count).
    fun reset() { tail.fill(0f); melCount = 0; embCount = 0 }

    // One 80 ms frame (1280 samples). Returns the wake score, 0-1; 0 until 1.28 s of audio has been heard.
    fun feed(frame: ShortArray, thresholds: FloatArray): Float {
        require(frame.size == FRAME) { "frame must be $FRAME samples" }
        require(thresholds.size == wordModels.size) { "one threshold per wake model" }
        fired = -1
        val audio = FloatArray(MEL_OVERLAP + FRAME)
        tail.copyInto(audio)
        for (i in 0 until FRAME) audio[MEL_OVERLAP + i] = frame[i].toFloat() // raw 16-bit values, as the model was trained
        audio.copyInto(tail, 0, FRAME, FRAME + MEL_OVERLAP)

        val mel = run(melModel, audio, longArrayOf(1, audio.size.toLong()))
        val n = mel.size / MEL_BINS // 8 new frames
        for (i in mel.indices) mel[i] = mel[i] / 10f + 2f // openWakeWord's scaling for the embedding model
        push(mels, mel)
        melCount = minOf(EMB_MELS, melCount + n)
        if (melCount < EMB_MELS) return 0f

        push(embs, run(embModel, mels, longArrayOf(1, EMB_MELS.toLong(), MEL_BINS.toLong(), 1)))
        embCount = minOf(WORD_EMBS, embCount + 1)
        if (embCount < WORD_EMBS) return 0f
        val scores = FloatArray(wordModels.size) { i -> if (thresholds[i] == OFF) -1f else run(wordModels[i], embs, longArrayOf(1, WORD_EMBS.toLong(), EMB_SIZE.toLong()))[0] }
        lastModel = scores.indices.maxBy { scores[it] }
        fired = firstOver(scores, thresholds)
        if (fired >= 0) firedScore = scores[fired]
        return maxOf(scores[lastModel], 0f)
    }

    // Slide the window left and put the new values at the end.
    private fun push(window: FloatArray, add: FloatArray) {
        window.copyInto(window, 0, add.size, window.size)
        add.copyInto(window, window.size - add.size)
    }

    private fun run(model: OrtSession, input: FloatArray, shape: LongArray): FloatArray =
        OnnxTensor.createTensor(env, FloatBuffer.wrap(input), shape).use { t ->
            model.run(mapOf(model.inputNames.first() to t)).use { out ->
                val buf = (out[0] as OnnxTensor).floatBuffer
                FloatArray(buf.remaining()).also { buf.get(it) }
            }
        }

    override fun close() { melModel.close(); embModel.close(); wordModels.forEach { it.close() } }

    companion object {
        const val SAMPLE_RATE = 16000
        const val FRAME = 1280            // 80 ms
        const val OFF = Float.MAX_VALUE   // a threshold that skips the model
        // Per model, in WakeService.WAKE_MODELS order (hey_jarvis_v0.1, jarvis_v1, jarvis_v2, brixo_v2).
        // Idle: hey 0.5 or v2 0.8 wakes him (v2 measured 11-17 on held-out clips: 10/10 at 0.8, 0.19 false wakes/h; v1 0.28/h).
        // Cut (his voice over a reply): hey or v1 at 0.5, as before; v2 stays off there until a retrain.
        // v2 fired on TV speech at very high scores (many false wakes, hey_jarvis scored low on the same audio): idle is "hey Jarvis" only until v2 is retrained with TV/room negatives.
        // jarvis_v2.onnx holds the retrain (v3b: added hours of radio/TV-like negatives and the owner's commands).
        // Held out: 10/10 of his Jarvis clips, 1 false wake in 25.8 h of TV-like audio at 0.8. Still OFF: that audio is far easier than his real TV. To try it: IDLE_AT = (0.5f, OFF, 0.8f).
        // 11-30: bare "Brixo" (brixo_v2: his Teach run 20261130-212901 + TTS incl. Russian-accent voices + radio negatives; vault/Research/brixo-wake-v1-2026-11-30.md).
        // Held out at 0.95: 10/10 his Brixo clips, 0/10 his commands, 1 false wake in 25.8 h radio, Russian voice 10/10. Same caveat as v3b: radio is easier than his TV. Never cuts a reply.
        // 12-06: hey_jarvis idle OFF, 54% of its wakes were false (32/59, 29 Nov-6 Dec); Robin's pick.
        val IDLE_AT = floatArrayOf(OFF, OFF, OFF, 0.95f)
        val CUT_AT = floatArrayOf(0.5f, 0.5f, OFF, OFF)
        // The first model at or over its own threshold, -1: none. A skipped model (OFF) never fires.
        fun firstOver(scores: FloatArray, at: FloatArray): Int = scores.indices.firstOrNull { at[it] != OFF && scores[it] >= at[it] } ?: -1
        private const val MEL_OVERLAP = 480
        private const val MEL_BINS = 32
        private const val EMB_MELS = 76
        private const val EMB_SIZE = 96
        private const val WORD_EMBS = 16
    }
}
