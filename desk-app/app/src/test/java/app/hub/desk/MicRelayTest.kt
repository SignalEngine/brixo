package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MicRelayTest {
    private val old = "old"
    private val new = "new"
    private val retired = ArrayList<String>()
    private fun relay() = MicRelay<String> { retired += it }
    private val B = 50_000L // elapsedRealtime of the wake (0 means no wake)

    // The talk-test case: wake at 0, the call-mode reopen starts at 160 ms and the new recorder's first frame comes 860 ms later.
    // Old frames every 80 ms until the new one reads; new frames every 80 ms after. Returns (used frames per reader, lostMs).
    private fun reopen(overlap: Boolean): Triple<Int, Int, Long> {
        val relay = relay(); val loss = MicLoss(3000, 80)
        relay.start(old, overlap = false)
        loss.wake(B)
        var oldUsed = 0; var newUsed = 0; var lost = -1L
        var oldOn = true
        val events = ArrayList<Pair<Long, String>>()
        for (t in 80L..1020L step 80) events += t to old  // the old recorder keeps reading through the open
        for (t in 1020L..3200L step 80) events += t to new // the new recorder's first frame at ~1020 ms
        events.sortBy { it.first }
        var started = false
        for ((t, r) in events) {
            if (!started && t >= 160) { relay.start(new, overlap); started = true }
            if (r === old && !oldOn) continue
            val used = relay.frame(r) {
                if (r === old) oldUsed++ else newUsed++
                loss.frame(B + t, false)?.let { lost = it.second }
            }
            if (!used && r === old) oldOn = false // replaced: the old reader stops
        }
        return Triple(oldUsed, newUsed, lost)
    }

    @Test fun reopenKeepsTheOldMicFeedingUntilTheNewOneReads() {
        val (oldUsed, _, lost) = reopen(overlap = true)
        assertEquals(12, oldUsed) // 80..1000: every old frame before the new one's first
        assertEquals(0L, lost)
    }

    @Test fun withoutOverlapTheReopenGapIsLost() {
        val (oldUsed, _, lost) = reopen(overlap = false)
        assertEquals(1, oldUsed)
        assertTrue("lost $lost", lost in 780L..900L) // the hole talk-test logged (median 859 ms)
    }

    @Test fun afterTheNewFrameTheOldReaderIsRefused() {
        val relay = relay()
        relay.start(old, false); relay.start(new, overlap = true)
        assertTrue(relay.frame(old) {})
        assertTrue(relay.frame(new) {})
        assertFalse(relay.frame(old) {})
        assertEquals(new, relay.live())
    }

    @Test fun aSecondReopenBeforeTakeoverDropsTheMiddleReader() {
        val mid = "mid"; val relay = relay()
        relay.start(old, false); relay.start(mid, true); relay.start(new, true)
        assertTrue(relay.frame(old) {})
        assertTrue(relay.frame(new) {})
        assertFalse(relay.frame(mid) {})
        assertFalse(relay.frame(old) {})
    }

    // P1 class: a retired reader is told to stop by whoever retires it, and a stop reaches every reader still open.
    @Test fun takeoverRetiresTheOldReaderAndStopAllStillReachesIt() {
        val relay = relay()
        relay.start(old, false); relay.start(new, overlap = true)
        relay.frame(new) {}
        assertEquals(listOf(old), retired)            // the new reader's first frame stops the old one
        assertEquals(listOf(old, new), relay.stopAll()) // old is still closing (blocked in read): mute must reach it too
        assertFalse(relay.frame(old) {}); assertFalse(relay.frame(new) {})
        relay.ended(old); relay.ended(new)
        assertEquals(emptyList<String>(), relay.stopAll())
    }

    @Test fun aReplacedPendingReaderIsRetired() {
        val relay = relay(); val mid = "mid"
        relay.start(old, false); relay.start(mid, true); relay.start(new, true)
        assertEquals(listOf(mid), retired)
    }

    // P2a class: callbacks from the old reader stay valid across a takeover (the audio ran on); a stop makes them stale.
    @Test fun takeoverKeepsCallbacksValidStopMakesThemStale() {
        val relay = relay()
        relay.start(old, false); relay.start(new, true)
        var e = -1; relay.frame(old) { e = relay.epoch }
        relay.frame(new) {}
        assertEquals(e, relay.epoch)
        relay.stopAll()
        assertTrue(e != relay.epoch)
    }

    // P2b class: a replacement that fails before its first frame leaves the old reader feeding, and asks for a retry.
    @Test fun failedReplacementKeepsTheOldReaderFeeding() {
        val relay = relay()
        relay.start(old, false); relay.start(new, true)
        assertTrue(relay.ended(new))
        assertEquals(emptyList<String>(), retired)
        assertTrue(relay.frame(old) {})
        assertEquals(old, relay.live())
        assertFalse(relay.ended(old)) // the live reader itself died: no retry, the normal restart
    }

    @Test fun sequentialStartRetiresTheLiveReader() {
        val relay = relay()
        relay.start(old, false); relay.start(new, overlap = false)
        assertEquals(listOf(old), retired)
        assertFalse(relay.frame(old) {})
    }

    // Round 2 P1 class: retiring a reader stops its recorder (a blocked read wakes), not only a flag; stop and close never overlap.
    @Test fun retireStopsTheRecorderOfEveryRetiredReader() {
        val stops = HashMap<String, Int>()
        val holds = mapOf("old" to MicHold(), "new" to MicHold(), "late" to MicHold())
        holds.forEach { (k, h) -> if (k != "late") h.attach { stops[k] = (stops[k] ?: 0) + 1 } }
        val relay = MicRelay<String> { holds.getValue(it).retire() }
        relay.start("old", false); relay.start("new", true); relay.start("late", true) // late is still opening
        assertFalse(relay.frame("new") {}) // "new" was replaced by "late" before it read
        assertEquals(null, stops["old"]) // new was replaced by late, so old still feeds
        relay.frame("late") {}           // late's first frame retires old
        assertEquals(1, stops["old"])
        val all = relay.stopAll()
        assertEquals(listOf("old", "new", "late"), all)
        assertEquals(1, stops["new"])    // new's recorder stopped when late replaced it
        assertTrue(holds.getValue("late").stopped)
        assertFalse(holds.getValue("late").attach {}) // retired while opening: its open must close at once
        assertEquals(1, stops["old"])    // stopped once, never again
    }

    @Test fun retireAfterDetachDoesNotTouchAClosingRecorder() {
        var stopped = 0; val h = MicHold()
        h.attach { stopped++ }; h.detach(); h.retire()
        assertEquals(0, stopped); assertTrue(h.stopped)
    }

    // Round 2 P2 class: overlapping frames count once (union), so a repeated frame cannot hide a gap.
    @Test fun repeatedFramesDoNotHideAGap() {
        val loss = MicLoss(3000, 80); loss.wake(50_000)
        loss.frame(50_080, false); loss.frame(50_080, false)
        var out: Pair<Long, Long>? = null
        for (t in 50_240L..53_040L step 80) out = loss.frame(t, false) ?: out
        assertEquals(80L, out!!.second)
    }

    // P2c class: the window's unsampled tail counts as lost.
    @Test fun unsampledTailIsLost() {
        val loss = MicLoss(3000, 80); loss.wake(50_000)
        assertEquals(null, loss.frame(50_080, false))
        val (gap, lost) = loss.frame(54_000, false)!!
        assertEquals(2920L, lost); assertEquals(2920L, gap)
    }

    @Test fun silentFramesCountAsLost() {
        val loss = MicLoss(3000, 80); loss.wake(B)
        var out: Pair<Long, Long>? = null
        for (t in 80L..3040L step 80) out = loss.frame(B + t, silent = t in 400L..1200L) ?: out
        assertEquals(0L, out!!.first)
        assertEquals(11 * 80L, out.second) // 400..1200: 11 frames of zeros
        assertEquals(400L, loss.zeroFirst); assertEquals(1200L, loss.zeroLast) // when the zeros were, after the wake
    }

    @Test fun noWakeNoReport() { assertEquals(null, MicLoss(3000, 80).frame(5000, false)) }
}
