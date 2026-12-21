package app.hub.desk

sealed class PresenceEvent {
    data class Seen(val x: Float) : PresenceEvent() // x: where his face is, -1 (the face's left) to 1
    object Away : PresenceEvent()
    object Dim : PresenceEvent()  // nobody for dimMs: the screen dims, the camera stays on
    object Wake : PresenceEvent() // a face or a movement while dim: the screen comes back, he waves
}

// Turns "is there a face in this frame, did anything move" (about one frame a second) into events for the face page.
// Pure Kotlin: no camera here, so the rules are unit tested on the JVM.
class Presence(private val awayMs: Long = 120_000, private val dimMs: Long = 600_000) {
    private var lastFace = -1L   // when a face was last in a frame (or he woke the robot); before any face, the first frame
    private var lastSeen = -1L   // when Seen was last reported
    private var away = false
    private var dimAt = -1L      // when Dim fired; -1 = not dim

    // Seen at most once every 2 s while a face is there; Away once, after awayMs with no face; Dim once, after dimMs.
    // While dim, a face or a movement gives Wake (movement only after MOTION_GRACE_MS: dimming the screen changes the room's light).
    // A face after Wake still gives Seen on the next frame, because away stays set.
    fun onFrame(faceX: Float?, nowMs: Long, moved: Boolean = false): PresenceEvent? {
        if (lastFace < 0) lastFace = nowMs
        if (dimAt >= 0) {
            if (faceX != null || (moved && nowMs - dimAt >= MOTION_GRACE_MS)) { dimAt = -1; lastFace = nowMs; return PresenceEvent.Wake }
            return null
        }
        if (faceX != null) {
            lastFace = nowMs
            val back = away
            away = false
            if (back || lastSeen < 0 || nowMs - lastSeen >= SEEN_GAP_MS) { lastSeen = nowMs; return PresenceEvent.Seen(faceX) }
            return null
        }
        if (!away && nowMs - lastFace >= awayMs) { away = true; return PresenceEvent.Away }
        if (nowMs - lastFace >= dimMs) { dimAt = nowMs; return PresenceEvent.Dim }
        return null
    }

    companion object { const val SEEN_GAP_MS = 2000L; const val MOTION_GRACE_MS = 3000L }
}
