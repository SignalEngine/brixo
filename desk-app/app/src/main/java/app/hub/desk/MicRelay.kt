package app.hub.desk

// Which mic reader's frames are used. A reopen (call mode, Bluetooth) keeps the old reader feeding until the new one has its first frame,
// so the 0.4-1.1 s the new recorder takes to open loses none of his words (talk-test micGapMs median 859 ms before this). No Android imports: JVM tested.
// A reader's hold on its recorder. retire() sets the stop flag and stops the recorder, which unblocks a read in progress
// (a flag alone is never seen by a reader blocked in AudioRecord.read). Stop and the reader's close never overlap.
class MicHold {
    @Volatile var stopped = false; private set
    private var halt: (() -> Unit)? = null
    // The recorder is open: false = already retired, close it now.
    @Synchronized fun attach(stopRec: () -> Unit): Boolean { if (stopped) return false; halt = stopRec; return true }
    @Synchronized fun retire() { stopped = true; halt?.let { halt = null; try { it() } catch (_: Exception) {} } }
    @Synchronized fun detach() { halt = null } // before the reader closes its recorder
}

class MicRelay<R : Any>(private val retire: (R) -> Unit) { // retire: stop that reader's recorder (MicHold.retire); it then closes it and calls ended
    private val open = LinkedHashSet<R>() // every reader started and not yet ended: a stop must reach each one
    private var live: R? = null // its frames are used
    private var next: R? = null // opened by a reopen: takes over at its first frame
    @Volatile var epoch = 0; private set // bumped by stopAll: a callback posted before it is stale (a takeover keeps it: the audio ran on)

    // overlap: the live reader keeps feeding until r has a frame; else the live one is retired now. A replacement that never read is retired either way.
    @Synchronized fun start(r: R, overlap: Boolean) {
        open += r
        next?.let { next = null; retire(it) }
        if (overlap && live != null) next = r else { live?.let(retire); live = r }
    }
    @Synchronized fun live(): R? = live

    // r has closed its recorder. true: it was a replacement that never read and the old reader still feeds: try the replacement again.
    @Synchronized fun ended(r: R): Boolean {
        open -= r
        if (next === r) { next = null; return live != null }
        if (live === r) live = null
        return false
    }

    // Mute, mic test, service end: every reader still open, each retired; none is used after.
    @Synchronized fun stopAll(): List<R> { live = null; next = null; epoch++; return open.toList().onEach(retire) }

    // One frame from reader r: use runs (one reader at a time) when r is the one in use. false: r was replaced, it should stop.
    fun frame(r: R, use: () -> Unit): Boolean = synchronized(this) {
        if (r === next) { live?.let(retire); live = r; next = null }
        if (r !== live) return false
        use()
        true
    }
}

// How much of his audio after the wake never reached Hub, over the first windowMs: time passed minus audio delivered, plus frames of exact zeros (a silenced mic).
class MicLoss(private val windowMs: Long, private val frameMs: Long) {
    private var from = 0L
    private var last = 0L // end of the audio covered so far (frames come near-ordered)
    private var got = 0L  // ms of window audio delivered (a frame read at t holds [t - frameMs, t])
    private var zeros = 0L
    private var gap = 0L
    var zeroFirst = -1L; private set // ms after the wake of the first and last all-zero frame (-1: none), read when frame() returns
    var zeroLast = -1L; private set

    fun wake(at: Long) { from = at; last = at; got = 0; zeros = 0; gap = 0; zeroFirst = -1; zeroLast = -1 }

    // A used frame, read at `at` (ms). Once a frame reaches the window's end: (longest gap, lost ms), and the count stops until the next wake.
    fun frame(at: Long, silent: Boolean): Pair<Long, Long>? {
        if (from == 0L) return null
        val end = from + windowMs
        val inWin = (minOf(at, end) - maxOf(at - frameMs, last)).coerceIn(0L, frameMs) // only what no earlier frame covered: a repeated frame adds nothing
        gap = maxOf(gap, minOf(at - frameMs, end) - last)
        last = maxOf(last, at)
        got += inWin; if (silent) { zeros += inWin; if (inWin > 0) { if (zeroFirst < 0) zeroFirst = at - from; zeroLast = at - from } }
        if (at < end) return null
        from = 0
        return gap to maxOf(0L, windowMs - got) + zeros
    }
}
