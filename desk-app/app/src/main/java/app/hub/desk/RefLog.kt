package app.hub.desk

// The mic test's reference: the exact bytes Jarvis's track accepted (16-bit mono) and the timestamps that place them against the mic.
// No Android imports: it is unit tested on the JVM. One writer thread, one reader.
class RefLog(private val maxBytes: Int = MAX_BYTES) {
    private val kept = java.io.ByteArrayOutputStream()
    private var accepted = 0L
    private var truncated = false
    private var ended = false
    private val writes = ArrayList<List<Long>>()
    private val track = ArrayList<List<Long>>()
    private val mic = ArrayList<List<Long>>()

    // `count` is what AudioTrack.write returned. A negative return ends the reference.
    @Synchronized fun append(bytes: ByteArray, off: Int, count: Int) {
        if (count < 0) ended = true
        if (ended) return
        accepted += count
        val n = minOf(count, maxBytes - kept.size())
        if (n < count) truncated = true
        kept.write(bytes, off, n)
    }

    @Synchronized fun write(tBefore: Long, tAfter: Long) { if (!ended) keep(writes, listOf(tBefore, tAfter, accepted / 2)) }
    @Synchronized fun trackTs(frame: Long, ns: Long, head: Long) = keep(track, listOf(frame, ns, head))
    @Synchronized fun micTs(frame: Long, ns: Long, got: Long) = keep(mic, listOf(frame, ns, got))
    private fun keep(series: ArrayList<List<Long>>, e: List<Long>) { if (series.size < MAX_ENTRIES) series.add(e) }

    @Synchronized fun pcm(): ByteArray = kept.toByteArray()

    // A series with no entries is left out.
    @Synchronized fun json(): Map<String, Any> = buildMap {
        put("refTruncated", truncated)
        for ((key, s) in listOf("writes" to writes, "trackTs" to track, "micTs" to mic)) if (s.isNotEmpty()) put(key, s.toList())
    }

    companion object {
        const val MAX_BYTES = 960_000 // 20 s at 24 kHz
        private const val MAX_ENTRIES = 400
    }
}
