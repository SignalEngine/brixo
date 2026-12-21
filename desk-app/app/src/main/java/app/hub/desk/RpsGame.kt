package app.hub.desk

import kotlin.random.Random

// One game of rock paper scissors: first to 2 wins, a draw is played again. Pure Kotlin, driven by hand frames and the clock: FaceWatch calls
// onFrame for every hand frame. Every change goes out through emit as one JSON picture of the whole game for the face page ('desk-game', logged
// by Hub). clip sends the frames a throw was read from to Hub's log.
// Fair by construction: Jarvis's pick is made at the 3rd pump of the count (commit), before "Shoot!" and before any frame of his throw is looked at.
//
// The states:
//   IDLE       no game. Nothing starts one here: a pick in the game menu (GameMenu.kt) or a voice ask calls start.
//   READY      the ready picture: count 0, three empty dots, the pumps are live at once. The first pump is count 1.
//   COUNT      his pumps 1, 2, 3. At 3 the pick is made and sent, then SHOOT one beat of his own pumping later (350-750 ms).
//              A count that stalls drops back to READY (the event says why: drop, dn; low = the fist went below the picture).
//   SHOOT      his hand is read: 600 ms from 200 ms after "Shoot!", then one more 600 ms look when nothing was clear.
//   REVEAL     2.2 s, then READY for the next round, or MATCH when someone has 2.
//   AGAIN      "Didn't catch that", 2 s, the pumps already count; then READY for the same round.
//   MATCH      6 s, then IDLE. 3 pumps during it start a new game at once (READY).
//   CANCELLED  "Game stopped", 2.5 s, then IDLE.
// The 3 s with no new start after any end are the menu's (GameMenu.rest).
class RpsGame(
    private val rand: Random = Random.Default,
    private val clip: (List<HandFrame>, String) -> Unit = { _, _ -> },
    private val emit: (String) -> Unit,
) {
    private enum class S { IDLE, READY, COUNT, SHOOT, REVEAL, AGAIN, MATCH, CANCELLED }
    @Volatile private var s = S.IDLE
    private val pumps = PumpCounter()
    var by = ""; private set          // what started this game: "menu", "voice", or "pumps" (a rematch during the match picture)
    private var first = false         // the next event is the first of a game: it carries by
    private var pumped = false        // he has pumped in this game (a voice start waits 8 s for his hand until then)
    private var round = 0; private var james = 0; private var jarvis = 0
    private var n = 0                 // COUNT: his pumps so far (3 = the pick is made, waiting for the shoot beat)
    private var pick: Shape? = null
    private var shootAt = 0L          // when "Shoot!" shows
    private var until = 0L            // REVEAL, AGAIN, MATCH, CANCELLED: when the hold ends
    private var waitFrom = 0L         // READY, COUNT: the start of the wait, or his last pump
    private var handAt = 0L           // when a hand was last in a frame
    private var misses = 0            // unread throws in a row
    private var cancelWhy = ""
    private var window = 1            // the read window now open: 1, or 2 (one more look)
    private val read = ArrayList<HandFrame>()
    private val run = ArrayDeque<HandFrame>() // READY, COUNT, AGAIN: the last hand frames of the count now running, for Hub's log
    @Volatile private var picture: String? = null
    val on: Boolean get() = s != S.IDLE

    // The last picture sent while a game is on, for a face page that loaded late. null: no game (start dots are not a game picture).
    fun currentPicture(): String? = picture

    // "Jarvis, rock paper scissors". Ignored while a game is on.
    fun start(by: String, now: Long) { if (s != S.IDLE) return; begin(by); ready(now) }
    fun stop(why: String, now: Long) { if (s != S.IDLE) off(why, now) }
    // A thumbs up on the match picture: a new match at once. false: not on the match picture.
    fun again(now: Long): Boolean { if (s != S.MATCH) return false; begin("again"); ready(now); return true }
    // The hand model could not start, so no frame will come: called in place of onFrame. It also ends the "Game stopped" picture.
    fun fail(now: Long) { if (s == S.CANCELLED) { if (now >= until) off(cancelWhy, now) } else if (s != S.IDLE) cancel("camera", now) }

    // f: this frame's hand, null = no hand. allowed: Jarvis is waiting and not muted.
    fun onFrame(f: HandFrame?, now: Long, allowed: Boolean) {
        if (s == S.IDLE) return
        if (!allowed) return off("busy", now) // a talk, the alarm or a mute has the face
        if (f != null) handAt = now
        when (s) {
            S.READY -> pumping(f, now)
            S.COUNT -> if (n < 3) pumping(f, now) else if (now >= shootAt) { s = S.SHOOT; window = 1; read.clear(); send("shoot", now) }
            S.SHOOT -> look(f, now)
            S.REVEAL -> if (now >= until) {
                if (james == WIN || jarvis == WIN) { s = S.MATCH; until = now + MATCH_MS; pick = null; pumps.reset(); send("match", now, winner = if (james == WIN) "james" else "jarvis") }
                else { round++; ready(now) }
            }
            S.AGAIN -> { pumping(f, now); if (s == S.AGAIN && now >= until) { s = S.READY; waitFrom = now; handAt = now; send("ready", now) } }
            S.MATCH -> if (pumps.onFrame(f, now, lenient = true) == 3) { begin("pumps"); ready(now) } else if (now >= until) off("done", now)
            S.CANCELLED -> if (now >= until) off(cancelWhy, now)
            S.IDLE -> {}
        }
    }

    // READY, COUNT 1-2, AGAIN: his pumps are live, counted by the in-game rules. A stalled count drops back to the ready picture; why it dropped,
    // its numbers and its frames go to Hub's log.
    private fun pumping(f: HandFrame?, now: Long) {
        if (f != null) { run.addLast(f); if (run.size > RUN_MAX) run.removeFirst() }
        val c = pumps.onFrame(f, now, lenient = true)
        if (c == 3) return commit(now)
        if (c != null) {
            if (c > 0) { pumped = true; waitFrom = now; s = S.COUNT; n = c; send("count", now, c) }
            else {
                val d = pumps.lastDrop
                if (run.isNotEmpty()) clip(run.toList(), "drop")
                run.clear(); s = S.READY; n = 0
                send("ready", now, drop = d, low = d != null && d.low > 1f)
            }
        }
        if (s == S.AGAIN) return
        val gone = if (by != "pumps" && !pumped) VOICE_HAND_MS else HAND_GONE_MS
        if (now - handAt >= gone) cancel("hand", now) else if (now - waitFrom >= IDLE_MS) cancel("idle", now)
    }

    // His throw: the frames from READ_SKIP_MS after "Shoot!" (the hand is still opening before that), READ_MS long. Nothing clear: one more window.
    private fun look(f: HandFrame?, now: Long) {
        val from = shootAt + READ_SKIP_MS + (window - 1) * READ_MS
        if (f != null && f.ms >= from && f.ms < from + READ_MS) read += f
        if (now < from + READ_MS) return
        val r = readThrow(read)
        if (r.shape == null && window == 1) { window = 2; read.clear(); return }
        if (read.isNotEmpty()) clip(read.takeLast(40), "rps")
        val his = r.shape
        if (his == null) { // "Didn't catch that": the same round again, with a new pick. His pumps count from now.
            misses++; s = S.AGAIN; until = now + AGAIN_MS; n = 0; pumps.reset(); run.clear()
            // low: no hand in view, or half the frames or more had a point below the picture
            send("again", now, minOf(misses, 3), votes = r, low = read.isEmpty() || read.count { fr -> fr.pts.any { it.y > 1f } } * 2 >= read.size)
            pick = null
            return
        }
        val mine = pick ?: return off("done", now)
        val winner = if (his == mine) "draw" else if (beats(his, mine)) "james" else "jarvis"
        if (winner == "james") james++ else if (winner == "jarvis") jarvis++
        misses = 0; s = S.REVEAL; until = now + REVEAL_MS
        send("reveal", now, his = his, winner = winner, votes = r)
    }

    private fun begin(by: String) { this.by = by; first = true; pumped = false; round = 1; james = 0; jarvis = 0; misses = 0 }
    private fun ready(now: Long) { s = S.READY; n = 0; pick = null; pumps.reset(); run.clear(); waitFrom = now; handAt = now; send("ready", now) }

    // The 3rd pump: Jarvis's pick is fixed now. It goes out with this event, so Hub's log has it before "Shoot!" and before the read.
    private fun commit(now: Long) {
        if (run.isNotEmpty()) clip(run.toList(), "count"); run.clear() // the frames of a count that reached 3, for Hub's log
        pick = Shape.values()[rand.nextInt(3)]
        shootAt = now + ((now - (pumps.firstAt ?: now)) / 2).coerceIn(BEAT_MIN_MS, BEAT_MAX_MS)
        pumped = true; s = S.COUNT; n = 3; handAt = now
        send("count", now, 3)
    }

    private fun cancel(why: String, now: Long) { s = S.CANCELLED; cancelWhy = why; until = now + CANCELLED_MS; pick = null; send("cancelled", now, why = why) }
    private fun off(why: String, now: Long) {
        send("off", now, why = why)
        s = S.IDLE; pick = null; read.clear(); run.clear(); round = 0; james = 0; jarvis = 0; pumps.reset()
    }

    // Field order is fixed: game, state, round, his score, jarvis, n, pick, his, winner, by, why, votes, window, drop, dn, low, at.
    private fun send(state: String, now: Long, n: Int = 0, his: Shape? = null, winner: String? = null, why: String? = null, votes: HandRead? = null, drop: PumpDrop? = null, low: Boolean = false) {
        val sb = StringBuilder("""{"game":"rps","state":"$state","round":$round,"james":$james,"jarvis":$jarvis,"n":$n""")
        val p = pick
        if (p != null && (state == "count" || state == "shoot" || state == "reveal" || state == "again")) sb.append(""","pick":"${p.name.lowercase()}"""")
        if (his != null) sb.append(""","his":"${his.name.lowercase()}"""")
        if (winner != null) sb.append(""","winner":"$winner"""")
        if (first) { first = false; sb.append(""","by":"$by"""") }
        if (why != null) sb.append(""","why":"$why"""")
        if (votes != null) sb.append(""","votes":[${votes.rock},${votes.paper},${votes.scissors},${votes.none}],"window":$window""")
        if (drop != null) sb.append(""","drop":"${drop.why}","dn":[${drop.had},${drop.ms.coerceIn(0L, 99_999L)},${drop.gone.coerceIn(0L, 99_999L)},${pct(drop.best)},${pct(drop.rise)},${pct(drop.side)},${pct(drop.low)}]""")
        if (low) sb.append(""","low":true""")
        val json = sb.append(""","at":$now}""").toString()
        picture = if (state == "off") null else json
        emit(json)
    }

    private fun pct(v: Float) = (v * 100).toInt().coerceIn(0, 99_999) // hundredths, so Hub's log line is whole numbers

    companion object {
        const val RUN_MAX = 40 // Hub takes at most 40 frames in a clip
        const val WIN = 2
        const val BEAT_MIN_MS = 350L
        const val BEAT_MAX_MS = 750L
        const val READ_SKIP_MS = 200L
        const val READ_MS = 600L
        const val REVEAL_MS = 2200L
        const val AGAIN_MS = 2000L
        const val MATCH_MS = 6000L
        const val CANCELLED_MS = 2500L
        const val HAND_GONE_MS = 5000L
        const val VOICE_HAND_MS = 8000L
        const val IDLE_MS = 20_000L
    }
}
