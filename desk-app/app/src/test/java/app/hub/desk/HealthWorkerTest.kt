package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HealthWorkerTest {
    private val both = HealthSync.PERMISSIONS
    private val bg = HealthSync.BACKGROUND

    @Test fun unpairedNeverPosts() = assertFalse(shouldPost(false, both))
    @Test fun pairedWithOnePermissionDoesNotPost() = assertFalse(shouldPost(true, setOf(both.first())))
    @Test fun pairedWithNoPermissionDoesNotPost() = assertFalse(shouldPost(true, emptySet()))
    @Test fun pairedWithBothPosts() = assertTrue(shouldPost(true, both))

    @Test fun workerNeedsTheFeature() = assertFalse(workerMayRead(both + bg, false))
    @Test fun workerNeedsThePermission() = assertFalse(workerMayRead(both, true))
    @Test fun workerReadsWithBoth() = assertTrue(workerMayRead(both + bg, true))
    @Test fun healthHelpKeepsItsBaseTextAndAddsCadenceOnlyWhenBackgroundReadIsAllowed() {
        val activity = java.io.File("src/main/java/app/hub/desk/HealthActivity.kt").readText()
        assertTrue(activity.contains("private lateinit var help: TextView"))
        assertTrue(activity.contains("Brixo reads steps and sleep from Health Connect. With two phones, the bigger step count for the day is kept."))
        assertTrue(activity.contains("on Samsung, turn on Samsung Health → Settings → Health Connect sync."))
        assertTrue(activity.contains("granted.containsAll(HealthSync.PERMISSIONS) && workerMayRead(granted, background)"))
        assertTrue(activity.contains("\$base Steps update about every 30 minutes."))
        assertFalse(activity.contains("findViewWithTag"))
    }

    @Test fun aFailureShowsEvenWithoutTheBackgroundPermission() {
        assertEquals("Life Hub refused this phone. Pair again.", healthStatus(both, false, "401"))
        assertEquals("Can't reach your Hub. Is Tailscale on?", healthStatus(both, false, "net"))
        assertEquals("Life Hub answered with an error (503). Try again later.", healthStatus(both, true, "http 503"))
        assertEquals("Couldn't read Health. Open Health and allow again.", healthStatus(both, false, "error"))
    }
    @Test fun missingReadPermissionsSayAllowHealth() = assertEquals("Allow Health below.", healthStatus(setOf(bg), true, "ok 09:05"))
    @Test fun noBackgroundSaysUpdatesWhenOpen() {
        assertEquals("Steps and sleep update when you open the app.", healthStatus(both, true, "ok 09:05"))
        assertEquals("Steps and sleep update when you open the app.", healthStatus(both + bg, false, "ok 09:05"))
    }
    @Test fun lastAttemptLines() {
        val g = both + bg
        assertEquals("Last sent 09:05", healthStatus(g, true, "ok 09:05"))
        assertEquals("Can't reach your Hub. Is Tailscale on?", healthStatus(g, true, "net"))
        assertEquals("Life Hub refused this phone. Pair again.", healthStatus(g, true, "401"))
        assertEquals("Not sent yet", healthStatus(g, true, null))
    }

    @Test fun deniedReadsLikeTheMissingBackgroundLine() =
        assertEquals("Steps and sleep update when you open the app.", healthStatus(both + bg, true, "denied"))
    @Test fun okLineShowsTodayOrTheDate() {
        val g = both + bg; val day = java.time.LocalDate.of(2026, 12, 9)
        assertEquals("Last sent today 09:05", healthStatus(g, true, "ok 2026-12-09 09:05", day))
        assertEquals("Last sent 2026-12-08 09:05", healthStatus(g, true, "ok 2026-12-08 09:05", day))
        assertEquals("Last sent 09:05", healthStatus(g, true, "ok 09:05", day)) // an older build's line
    }
}
