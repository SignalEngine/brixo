package app.hub.desk

// The game menu: the one way into every desk game by hand. Pure Kotlin, driven by hand frames, taps and the clock: FaceWatch calls onFrame
// for every hand frame while no game is on. Every change goes out through emit as one JSON picture for the face page ('desk-game' with
// game "menu", logged by Hub). clip sends hand frames to Hub's log: the two fists that opened the menu ("fists"), the pointing hand of a
// pick ("menu"). near gets one line for a fist hold that broke, and one for a fist pair held too high. pick: the game to start now.
//
// The states:
//   IDLE       no menu. Crossed forearms held 0.8 s (CrossHold) open it. With fists = true (tests only since 11-18), two fists together in front of his chest (FistHold), held 1 s, open it too. When the fists are first seen one start
//              dot goes out (the rock paper scissors dots1 picture), and a second (dots2) at half the hold: once each for a hold.
//              A fist pair seen for 1 s but too high (above the chest line) sends one "hint" picture ("Lower your fists"), once a hold.
//   OPEN       the app tiles (APPS, 18 of them: Games first); Games or Mood swaps in its grid (GAMES or MOODS, with Back) and Back swaps back. At most VISIBLE tiles show: when there
//              are more rows, a strip above (once scrolled) and below the grid scrolls one row every SCROLL_MS while the finger is on it, and never picks. For SETTLE_MS pointing is ignored (his hands are still
//              fists). Then a pointing finger moves the tile cursor over a grid (GridCursor); DWELL_MS on a
//              tile picks it (FRESH_MS for a cursor that has just appeared). A tap picks at once. A menu opened by a gesture: no hand and no tap for 15 s, or 60 s
//              with no pointing hand and no tap: CANCELLED. Opened any other way: hand frames are ignored, 60 s with no tap: CANCELLED.
//   PICKED     0.3 s (the tile pulses), then the game starts: its ready picture takes the menu's place. No off event is sent.
//   CANCELLED  "No game picked", 2.5 s, then IDLE.
// Every end but a pick is followed by 3 s with no fists start; FaceWatch calls rest() when a game ends, for the same 3 s.
class GameMenu(
    private val clip: (List<HandFrame>, String) -> Unit = { _, _ -> },
    private val near: (String) -> Unit = {},
    private val pick: (String, Long) -> Unit = { _, _ -> },
    private val emit: (String) -> Unit,
    private val features: () -> Set<String>? = { null }, // which parts of Hub are on; null = all tiles
    private val fists: Boolean = false, // two fists together open it too: off since 11-18 (the hold lost his still-held fists; Robin: "X only")
) {
    private enum class S { IDLE, OPEN, PICKED, CANCELLED }
    @Volatile private var s = S.IDLE
    private val hold = FistHold()
    private val arms = CrossHold()      // crossed forearms held 0.8 s also open it (Robin 11-18: read better than the fists)
    private var tiles = APPS          // the list on screen: APPS, GAMES or MOODS
    private var cursor = GridCursor(APPS.size, COLS_TALL)
    private var at = NONE             // OPEN: what the finger is on: a tile (its index in tiles), UP, DOWN or NONE
    var by = ""; private set          // what opened this menu: "fists", "arms", "voice" or "back" (a game's Menu button)
    private var first = false         // the next event is the first of a menu: it carries by
    private var tall = true           // the camera's picture is upright: the tiles are stacked and the cursor goes down
    private var fill = 0              // OPEN: ms the ring on the cursor's tile or strip takes to fill; 0 = no cursor
    private var dwellFrom = 0L        // OPEN: since when the cursor has been on it
    private var openAt = 0L           // when the menu opened
    private var seenAt = 0L           // when a hand was last in a frame, or the menu opened
    private var pointAt = 0L          // when a pointing hand was last in a frame, or the menu opened
    private var until = 0L            // PICKED: when the game starts. CANCELLED: when it ends
    private var gapUntil = 0L         // IDLE: no fists start before this
    private var endWhy = ""           // CANCELLED: the why of the off that follows
    private var picked = -1; private var via = "" // PICKED: the tile, and "point" or "tap"
    private var dotted = false; private var cued = false // IDLE: the two start dots of this hold have been sent
    private var heldMs = 0L; private var heldStats = ""  // IDLE: the hold now running, for the near-miss line
    private var highNoted = false     // IDLE: the too-high line of this episode has been written
    private var pointer: HandFrame? = null
    private val path = ArrayList<Int>()
    private val trail = ArrayDeque<HandFrame>()
    @Volatile private var picture: String? = null
    val on: Boolean get() = s != S.IDLE
    val starting: Boolean get() = s == S.IDLE && hold.holding // two fists are being held: not a wave, not a salute, not an idle clip
    // The last picture sent while the menu is on, for a face page that loaded late. null: no menu.
    fun currentPicture(): String? = picture

    // "Jarvis, menu" or a game's Menu button. Ignored while the menu is on.
    fun start(by: String, now: Long, tall: Boolean) { if (s == S.IDLE) open(by, now, tall, null) }
    fun stop(why: String, now: Long) { if (s != S.IDLE) off(why, now) }
    // A game has just ended: 3 s with no fists start.
    fun rest(now: Long) { if (s == S.IDLE) { gapUntil = now + START_GAP_MS; idle() } }
    // The hand model could not start, so no frame will come: called in place of onFrame. It also ends the "No game picked" picture.
    fun fail(now: Long) { if (s == S.CANCELLED) { if (now >= until) off(endWhy, now) } else if (s != S.IDLE) cancel("camera", now) }
    // He tapped a tile on the face.
    fun tap(tile: Int, now: Long) { if (s == S.OPEN) { seenAt = now; pointAt = now; choose(tile, "tap", now) } }

    // hands: every hand on this frame (0 to 2). allowed: Jarvis is waiting and not muted. brow: his brow's y, when known. tall: the picture is upright.
    fun onFrame(hands: List<HandFrame>, now: Long, allowed: Boolean, brow: Float?, tall: Boolean) {
        if (s == S.IDLE) {
            if (!allowed || now < gapUntil) return idle()
            if (arms.onFrame(hands, now)) { clip(arms.left.toList(), "cross"); clip(arms.right.toList(), "cross"); idle(); return open("arms", now, tall, null) }
            if (!fists) return
            if (hold.onFrame(hands, now, brow)) return fistStart(now, tall)
            val held = if (hold.holding) hold.heldMs else 0L
            if (held < heldMs && heldMs >= NEAR_MS) near("menu near miss: held $heldMs ms, $heldStats")
            heldMs = held
            if (!hold.holding) { dotted = false; cued = false }
            else {
                heldStats = stats()
                if (!dotted) { dotted = true; emit("""{"game":"rps","state":"dots1","round":0,"james":0,"jarvis":0,"n":1,"at":$now}""") }
                if (!cued && held >= HALF_MS) { cued = true; emit("""{"game":"rps","state":"dots2","round":0,"james":0,"jarvis":0,"n":2,"at":$now}""") }
            }
            if (hold.highMs(now) < HIGH_MS) highNoted = false
            else if (!highNoted) { highNoted = true; near("menu fists too high: ${hold.highNote}"); emit("""{"game":"menu","state":"hint","cur":-1,"fill":0,"tall":$tall,"at":$now}""") }
            return
        }
        if (!allowed) return off("busy", now) // a talk, the alarm or a mute has the face
        if (hands.isNotEmpty()) seenAt = now
        when (s) {
            S.OPEN -> choosing(if (gesture) hands else emptyList(), now) // opened by touch or voice: hands do nothing, taps only
            S.PICKED -> if (now >= until) go(now)
            S.CANCELLED -> if (now >= until) off(endWhy, now)
            S.IDLE -> {}
        }
    }

    private val gesture get() = by == "arms" || by == "fists"
    private fun stats(): String { val n = hold.numbers(); return "gap ${f2(n[0])}, level ${f2(n[1])}, y ${f2(n[2])}, brow ${f2(n[3])}, share ${f2(n[4])}" }
    private fun idle() { hold.reset(); arms.reset(); dotted = false; cued = false; heldMs = 0L; highNoted = false }

    private fun fistStart(now: Long, tall: Boolean) {
        val pose = hold.numbers()
        if (hold.left.isNotEmpty()) { clip(hold.left.toList(), "fists"); clip(hold.right.toList(), "fists") }
        idle()
        open("fists", now, tall, pose)
    }

    private fun open(by: String, now: Long, tall: Boolean, pose: List<Float>?) {
        this.by = by; first = true; this.tall = tall
        show(appsFor(features())); picked = -1; via = ""
        s = S.OPEN; openAt = now; seenAt = now; pointAt = now
        send("open", now, pose = pose)
    }

    // A list comes up (the menu opens, or Games or Back): top row, a new cursor.
    private fun show(list: List<String>) {
        tiles = list; cursor = GridCursor(list.size, if (tall) COLS_TALL else colsWide(list.size)); pointer = null; path.clear(); trail.clear(); fill = 0; at = NONE
    }

    private fun choosing(hands: List<HandFrame>, now: Long) {
        val was = at
        val p = if (now - openAt < SETTLE_MS) null else primaryHand(hands.filter(::isPointing), pointer?.takeIf { now - it.ms <= ColCursor.GRACE_MS })
        if (p != null) { pointAt = now; pointer = p; trail.addLast(p); if (trail.size > TRAIL_MAX) trail.removeFirst() }
        val moved = cursor.onFrame(p, now)
        if (moved && cursor.target != was) { // the cursor came, moved or went: the wait starts again
            at = cursor.target
            if (at >= 0) { path += at; if (path.size > PATH_MAX) path.removeAt(0) }
            fill = when { at == NONE -> 0; at < 0 -> SCROLL_MS; was == NONE && !cursor.had -> FRESH_MS; else -> DWELL_MS }
            dwellFrom = now
            send("open", now)
        } else if (fill > 0 && pointer?.ms == now && now - dwellFrom >= fill) {
            if (at >= 0) return choose(at, "point", now)
            // a strip: one row. The finger stays where it is: on a strip that stays it fills again, one that has gone is empty space.
            cursor.scroll(if (at == UP) -1 else 1)
            at = cursor.target; fill = if (at == UP || at == DOWN) SCROLL_MS else 0; dwellFrom = now
            send("open", now)
        }
        if (gesture && now - seenAt >= HAND_GONE_MS) cancel("hand", now) else if (now - pointAt >= IDLE_MS) cancel("idle", now)
    }

    private fun choose(tile: Int, how: String, now: Long) {
        if (s != S.OPEN || tile !in tiles.indices) return
        if (how == "point" && trail.isNotEmpty()) clip(trail.toList(), "menu")
        if (tiles[tile] == "games" || tiles[tile] == "mood" || tiles[tile] == "back") { // the other grid, in place: still open, and pointing settles again
            show(when (tiles[tile]) { "games" -> GAMES; "mood" -> MOODS; else -> appsFor(features()) }); openAt = now; seenAt = now; pointAt = now
            return send("open", now)
        }
        picked = tile; via = how
        s = S.PICKED; until = now + PICK_MS
        send("picked", now)
    }

    // The pulse is over: the game starts, and its ready picture takes the menu's place.
    private fun go(now: Long) {
        val name = tiles[picked]
        s = S.IDLE; picture = null; idle(); gapUntil = 0L
        pick(name, now)
    }

    private fun cancel(why: String, now: Long) { s = S.CANCELLED; endWhy = why; until = now + CANCELLED_MS; send("cancelled", now, why = why) }
    private fun off(why: String, now: Long) { send("off", now, why = why); s = S.IDLE; idle(); gapUntil = now + START_GAP_MS }

    // Field order is fixed: game, state, cur, fill, tall, tiles, top, strip, pick, via, by, why, fists, tip, path, at.
    // top: the first row in view; strip: "up" or "down" when the finger is on a scroll strip (cur -1, fill its ring).
    // tiles: the games in tile order (the face page draws this list; an app from before 2026-11-24 sent none).
    // cur: the tile his finger is on (-1 none); fill: ms its ring takes to fill. pick, via: the game picked and how (point|tap).
    // fists: the start as it was seen (gap, level in hand sizes; y of the knuckles' middle; his brow's y; the share of
    // frames with the pair; ms held). tip, path: where the cursor was (in tiles, before rounding) and the tiles it had been on.
    private fun send(state: String, now: Long, why: String? = null, pose: List<Float>? = null) {
        val cur = if (state == "open" && at >= 0) at else -1
        val strip = if (state != "open") null else if (at == UP) "up" else if (at == DOWN) "down" else null
        val sb = StringBuilder("""{"game":"menu","state":"$state","cur":$cur,"fill":${if (cur >= 0 || strip != null) fill else 0},"tall":$tall,"tiles":${tiles.joinToString(",", "[", "]") { "\"$it\"" }},"top":${cursor.top}""")
        if (strip != null) sb.append(""","strip":"$strip"""")
        if (state == "picked") sb.append(""","pick":"${tiles[picked]}","via":"$via"""")
        if (first) { first = false; sb.append(""","by":"$by"""") }
        if (why != null) sb.append(""","why":"$why"""")
        if (pose != null) sb.append(""","fists":[${f2(pose[0])},${f2(pose[1])},${f2(pose[2])},${f2(pose[3])},${f2(pose[4])},${pose[5].toInt()}]""")
        if (state == "picked" && via == "point") sb.append(""","tip":${f2(cursor.px)},"path":[${path.joinToString(",")}]""")
        val json = sb.append(""","at":$now}""").toString()
        picture = if (state == "off") null else json
        emit(json)
    }

    companion object {
        // The three lists, in tile order. FaceWatch.startPicked takes these names ('russian' is the Hub's voice drill, app names go to Hub as {type:'app'}, mood names as {type:'mood'};
        // 'games', 'mood' and 'back' only swap the lists). Noughts and crosses and Copy Me came off the menu 2026-11-24.
        val APPS = listOf("mood", "games", "cook", "engineer", "russian", "weather", "water", "heaters", "hoover", "reminders", "shopping", "lifehub")
        // The tiles that belong to a Hub feature; the other eight (mood, games, cook, weather, water, reminders, shopping, lifehub) are core.
        private val APP_FEATURE = mapOf("engineer" to "engineer", "russian" to "language", "heaters" to "heaters", "hoover" to "hoover")
        fun appsFor(on: Set<String>?): List<String> = if (on == null) APPS else APPS.filter { a -> APP_FEATURE[a]?.let { it in on } ?: true }
        val GAMES = listOf("rps", "focus", "edge", "dots", "countdown", "back")
        val MOODS = listOf("cheeky", "grumpy", "rude", "normal", "back")
        const val VISIBLE = 8 // at most this many tiles show at once
        const val SCROLL_MS = 700
        const val NONE = -1
        const val UP = -2
        const val DOWN = -3
        const val COLS_TALL = 2 // upright: 2 across (4 rows when the grid is full: 8 tiles)
        // Sideways: 2 across for 4 tiles, 3 for 5 or 6, 4 for 7 or 8 (the face page's menuCols has the same rule).
        fun colsWide(n: Int) = if (n <= 4) 2 else if (n <= 6) 3 else 4
        val COLS_WIDE = colsWide(APPS.size)
        const val DWELL_MS = 1000
        const val FRESH_MS = 1500
        const val SETTLE_MS = 600L
        const val PICK_MS = 300L
        const val CANCELLED_MS = 2500L
        const val HAND_GONE_MS = 15_000L
        const val IDLE_MS = 60_000L
        const val START_GAP_MS = 3000L
        const val HALF_MS = 500L
        private const val NEAR_MS = 500L
        private const val HIGH_MS = 1000L
        private const val PATH_MAX = 12
        private const val TRAIL_MAX = 40
    }
}

// The cursor over the menu's grid of tiles (row by row, cols across): one ColCursor for each axis, so a pointing finger moves across and down.
// A new cursor starts on tile 1 (the tile it always started on). A grid cell with no tile (the last row of a part-full grid) is the last tile.
// With more rows than fit (VISIBLE tiles), the down axis is [up strip] + the rows in view + [down strip]. Both strips' places are always there
// (tiles never move when a strip shows or goes); one with nothing to scroll to is empty space.
class GridCursor(private val n: Int, private val cols: Int) {
    private val rows = (n + cols - 1) / cols
    private val vis = minOf(rows, maxOf(1, GameMenu.VISIBLE / cols))
    private val scrolls = rows > vis
    private val across = ColCursor(cols, down = false, start = 1 % cols)
    private val down = ColCursor(if (scrolls) vis + 2 else rows, down = true, start = 1 / cols + if (scrolls) 1 else 0)
    var top = 0; private set  // the first row in view
    var col = -1; private set // the tile (its index in the whole list), -1 = none
    var target = GameMenu.NONE; private set // the tile, or GameMenu.UP / DOWN / NONE
    var had = false; private set // there was a cursor on the frame before this one (a strip or empty space counts)
    var px = 0f; private set  // its place in tiles before rounding (row-major, for the log)
    fun reset() { across.reset(); down.reset(); col = -1; target = GameMenu.NONE; had = false; top = 0 }
    // true: the cursor's place changed.
    fun onFrame(f: HandFrame?, now: Long): Boolean {
        had = across.col >= 0 && down.col >= 0
        val a = across.col; val d = down.col
        across.onFrame(f, now); down.onFrame(f, now)
        px = if (scrolls) (top + (down.px - 1f).coerceIn(0f, vis - 1f)) * cols + across.px else down.px * cols + across.px
        settle()
        return across.col != a || down.col != d
    }
    fun scroll(by: Int) { top = (top + by).coerceIn(0, rows - vis); settle() }
    private fun settle() {
        target = when {
            across.col < 0 || down.col < 0 -> GameMenu.NONE
            !scrolls -> minOf(down.col * cols + across.col, n - 1)
            down.col == 0 -> if (top > 0) GameMenu.UP else GameMenu.NONE
            down.col == vis + 1 -> if (top < rows - vis) GameMenu.DOWN else GameMenu.NONE
            else -> minOf((top + down.col - 1) * cols + across.col, n - 1)
        }
        col = if (target >= 0) target else -1
    }
}
