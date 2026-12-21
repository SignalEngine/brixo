package app.hub.desk

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// The Android back gesture (a swipe from the screen's edge) goes to the face page, which goes back. It never closes the app.
// MainActivity needs Android, so this reads its source.
class BackGestureTest {
    private val src = File("src/main/java/app/hub/desk/MainActivity.kt").readText()

    @Test fun backIsAlwaysCaughtAndSentToThePage() {
        val callback = src.substringAfter("onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {", "").substringBefore("})\n")
        assertTrue("the activity has no always-on back callback", callback.contains("override fun handleOnBackPressed()"))
        assertTrue("back does not reach the page", callback.contains("""web.evaluateJavascript("window.dispatchEvent(new Event('desk-back'))", null)"""))
        assertFalse("back must never close the app", Regex("\\bfinish|isEnabled|onBackPressed\\(\\)").containsMatchIn(callback.replace("handleOnBackPressed()", "")))
    }

    // MainActivity's bridge: the talk ends before the menu starts. Ending it tells MainActivity "waiting" in the same main-thread call
    // (DeskSession -> WakeService.state -> faceFn sets gameAllowed), so the menu's first frame never sees a talk.
    @Test fun toMenuEndsTheTalkFirstAndCanMenuSaysWhetherTheCameraRuns() {
        assertTrue(src.contains("@JavascriptInterface fun toMenu() = later { openMenu() }"))
        val toMenu = src.substringAfter("private fun openMenu() {").substringBefore("\n    }")
        val end = toMenu.indexOf("Desk.service?.endTalkForMenu()"); val open = toMenu.indexOf(".toMenu()", end.coerceAtLeast(0))
        assertTrue("the talk is not ended before the menu starts: $toMenu", end >= 0 && open > end)
        assertTrue(src.contains("@JavascriptInterface fun canMenu(): Boolean = !BuildConfig.BRIXO_MODEL_FREE && watch != null"))
        assertTrue("canMenu is read on the WebView's thread", src.contains("@Volatile private var watch: FaceWatch? = null"))
        val service = File("src/main/java/app/hub/desk/WakeService.kt").readText()
        assertTrue(service.contains("fun endTalkForMenu() { session.onMenuBack() }"))
    }

    // WakeService and MainActivity need Android, so this reads their source: the ring is stopped by the calls a spoken "stop" ends in.
    @Test fun theRingIsStoppedAsASpokenStopStopsItAndBackOpensTheMenuWhileItRings() {
        val service = File("src/main/java/app/hub/desk/WakeService.kt").readText()
        assertTrue("a plain ring: timer(0), only while it rings (it also cancels a running countdown); a cook ring: cookStopRing()",
            service.contains("override fun silenceRing() { if (timerRinging) timer(0); if (cookRinging) cookStopRing() }"))
        assertTrue(service.contains("val alarmRinging: Boolean get() = timerRinging || cookRinging"))
        assertTrue("the plain ring starts at time's up", service.substringAfter("private val timeUp = Runnable {").substringBefore("override fun chime").contains("timerRinging = true"))
        assertTrue("any timer() call ends the ring", service.substringAfter("override fun timer(seconds: Int) {").substringBefore("private val timeUp").contains("timerRinging = false"))
        assertTrue("so does its last round", service.contains("else main.postDelayed({ timerRinging = false; releaseLock(); alarmVolume(false) }, ALARM, ALARM_ROUND_GAP_MS)"))
        assertTrue(File("src/main/java/app/hub/desk/TalkSocket.kt").readText().contains("override fun silenceRing() = host.silenceRing()"))
        // from the second round the "Time's up" card is gone and the page's back does nothing on a bare face, so the phone goes to the menu itself
        val back = src.substringAfter("override fun handleOnBackPressed() {").substringBefore("})\n")
        assertTrue(back, back.contains("if (watch != null && Desk.service?.alarmRinging == true) openMenu()"))
    }

    @Test fun thePageListensForTheSameEvent() {
        val page = File("../../hub/web/src/desk/DeskScreen.tsx").readText()
        assertTrue(page.contains("addEventListener('desk-back'"))
    }
}
