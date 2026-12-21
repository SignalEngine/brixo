package app.hub.desk

import kotlin.math.abs

// "Did anything move": compares a small brightness grid of this frame with the last one.
// Pure Kotlin (ARGB pixels in, a yes/no out) so it is unit tested on the JVM.
class Motion(private val cols: Int = 16, private val rows: Int = 12) {
    private var last: IntArray? = null

    // pixels: ARGB, w x h. True when enough cells changed brightness. The average change is taken off first,
    // so the camera's exposure changing (or the room light dimming) is not counted as movement.
    fun moved(pixels: IntArray, w: Int, h: Int): Boolean {
        val grid = grid(pixels, w, h)
        val prev = last
        last = grid
        if (prev == null) return false
        val mean = grid.indices.sumOf { grid[it] - prev[it] }.toDouble() / grid.size
        val changed = grid.indices.count { abs(grid[it] - prev[it] - mean) > CELL_DIFF }
        return changed >= grid.size * MOVED_SHARE
    }

    private fun grid(px: IntArray, w: Int, h: Int): IntArray {
        val sum = IntArray(cols * rows); val n = IntArray(cols * rows)
        for (y in 0 until h) for (x in 0 until w) {
            val c = px[y * w + x]
            val luma = (299 * (c shr 16 and 0xff) + 587 * (c shr 8 and 0xff) + 114 * (c and 0xff)) / 1000
            val i = (y * rows / h) * cols + x * cols / w
            sum[i] += luma; n[i]++
        }
        return IntArray(sum.size) { if (n[it] == 0) 0 else sum[it] / n[it] }
    }

    companion object { const val CELL_DIFF = 15; const val MOVED_SHARE = 0.06 }
}
