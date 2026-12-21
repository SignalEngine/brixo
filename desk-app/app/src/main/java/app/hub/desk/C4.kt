package app.hub.desk

import kotlin.random.Random

// Connect 4: the board and Jarvis's play. The board is 42 chars, 'X' (him), 'O' (Jarvis) or '.', cell = row * 7 + col, row 0 at the top.
const val C4_COLS = 7
const val C4_ROWS = 6
const val C4_DEPTH = 5
const val C4_WIN = 1000
private const val C4_INF = 1_000_000
private val C4_ORDER = listOf(3, 2, 4, 1, 5, 0, 6) // centre first
private val C4_DIRS = listOf(0 to 1, 1 to 0, 1 to 1, 1 to -1) // across, down, down-right, down-left (row step, col step)
// Every four cells in a line: 24 across, 21 down, 12 + 12 on the diagonals.
val C4_WINDOWS: List<IntArray> = ArrayList<IntArray>().also { out ->
    for (r in 0 until C4_ROWS) for (c in 0 until C4_COLS) for ((dr, dc) in C4_DIRS) {
        val r3 = r + 3 * dr; val c3 = c + 3 * dc
        if (r3 in 0 until C4_ROWS && c3 in 0 until C4_COLS) out.add(IntArray(4) { (r + it * dr) * C4_COLS + c + it * dc })
    }
}
private val C4_AT: List<List<IntArray>> = List(C4_COLS * C4_ROWS) { cell -> C4_WINDOWS.filter { w -> cell in w } } // the lines through each cell
private val C4_VALUE = intArrayOf(0, 1, 4, 16, 0)
private fun c4Other(who: Char) = if (who == 'O') 'X' else 'O'
private fun c4Same(b: CharArray, w: IntArray) = b[w[0]] != '.' && b[w[0]] == b[w[1]] && b[w[1]] == b[w[2]] && b[w[2]] == b[w[3]]
private fun c4WonAt(b: CharArray, cell: Int) = C4_AT[cell].any { c4Same(b, it) }

// The row a disc dropped in this column lands on: the lowest free one. -1: the column is full.
fun c4Row(b: CharArray, col: Int): Int { for (r in C4_ROWS - 1 downTo 0) if (b[r * C4_COLS + col] == '.') return r; return -1 }
// Drop a disc: the cell it lands on, or -1 when the column is full.
fun c4Drop(b: CharArray, col: Int, who: Char): Int { val r = c4Row(b, col); if (r < 0) return -1; val cell = r * C4_COLS + col; b[cell] = who; return cell }
fun c4Full(b: CharArray) = b.none { it == '.' }
// The first four in a line anywhere on the board (its cells, top first), or null.
fun c4Line(b: CharArray): List<Int>? = C4_WINDOWS.firstOrNull { c4Same(b, it) }?.toList()
// The four in a line that the disc on this cell is part of, or null.
fun c4LineAt(b: CharArray, cell: Int): List<Int>? = C4_AT[cell].firstOrNull { c4Same(b, it) }?.toList()

// How good the board is for `who`: every line of four that only one side is in counts for that side (1, 4 or 16 for one, two or three
// discs), and each disc in the centre column counts 3.
fun c4Eval(b: CharArray, who: Char): Int {
    var s = 0
    for (w in C4_WINDOWS) {
        var mine = 0; var theirs = 0
        for (i in w) { val ch = b[i]; if (ch == who) mine++ else if (ch != '.') theirs++ }
        if (theirs == 0) s += C4_VALUE[mine] else if (mine == 0) s -= C4_VALUE[theirs]
    }
    for (r in 0 until C4_ROWS) { val ch = b[r * C4_COLS + 3]; if (ch == who) s += 3 else if (ch != '.') s -= 3 }
    return s
}

// Negamax with alpha-beta: the value of the board for `who`, who is to move, looking `depth` moves ahead. A win counts more the sooner it comes.
private fun c4Search(b: CharArray, who: Char, depth: Int, a: Int, beta: Int): Int {
    if (depth == 0) return c4Eval(b, who)
    var alpha = a; var best = -C4_INF; var any = false
    for (c in C4_ORDER) {
        val cell = c4Drop(b, c, who)
        if (cell < 0) continue
        any = true
        val v = if (c4WonAt(b, cell)) C4_WIN + depth else -c4Search(b, c4Other(who), depth - 1, -beta, -alpha)
        b[cell] = '.'
        if (v > best) best = v
        if (best > alpha) alpha = best
        if (alpha >= beta) break
    }
    return if (any) best else 0 // a full board: a draw
}

// Would a disc of `who` in this column make four? The board is left as it was.
fun c4Wins(b: CharArray, col: Int, who: Char): Boolean { val cell = c4Drop(b, col, who); if (cell < 0) return false; val won = c4WonAt(b, cell); b[cell] = '.'; return won }

// Jarvis's move. how: "win" (a win that is there now is always taken), "block" (else his win next move is always blocked), "random"
// (`slip` of the time: any column that does not hand him a win next move) or "search" (the best column `depth` moves ahead; ties go to
// the centre). score: the search's value (C4_WIN for a win, 0 for a block or a random move). The board must have a free column; it is left as it was.
data class C4Pick(val col: Int, val how: String, val score: Int)
fun c4Move(b: CharArray, rand: Random, slip: Double, depth: Int = C4_DEPTH): C4Pick {
    val free = C4_ORDER.filter { c4Row(b, it) >= 0 }
    free.firstOrNull { c4Wins(b, it, 'O') }?.let { return C4Pick(it, "win", C4_WIN) }
    free.firstOrNull { c4Wins(b, it, 'X') }?.let { return C4Pick(it, "block", 0) }
    val safe = free.filter { c -> val cell = c4Drop(b, c, 'O'); val gives = C4_ORDER.any { c4Wins(b, it, 'X') }; b[cell] = '.'; !gives }.ifEmpty { free }
    if (slip > 0.0 && rand.nextDouble() < slip) return C4Pick(safe[rand.nextInt(safe.size)], "random", 0)
    var best = -C4_INF; var pick = safe[0]
    for (c in safe) {
        val cell = c4Drop(b, c, 'O')
        val v = -c4Search(b, 'X', depth - 1, -C4_INF, -best)
        b[cell] = '.'
        if (v > best) { best = v; pick = c }
    }
    return C4Pick(pick, "search", best)
}
