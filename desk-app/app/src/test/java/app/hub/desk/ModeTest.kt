package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ModeTest {
    @Test fun ensureTakesThePersistedModeOnce() {
        Mode.reset(); Mode.ensureFrom(false); assertFalse(Mode.docked)
        Mode.ensureFrom(true); assertFalse("a second ensure must not overwrite", Mode.docked)
        Mode.reset(); assertTrue(Mode.docked)
    }
    @Test fun `a call back starts only when he is free`() {
        assertTrue(callAllowed(true, true, false, false))
        assertFalse(callAllowed(false, true, false, false)); assertFalse(callAllowed(true, false, false, false))
        assertFalse(callAllowed(true, true, true, false)); assertFalse(callAllowed(true, true, false, true))
    }
    @Test fun talkOnlyWhenDockedAndFree() {
        assertTrue(talkAllowed(true, false, false))
        assertFalse(talkAllowed(false, false, false)); assertFalse(talkAllowed(true, true, false)); assertFalse(talkAllowed(true, false, true))
    }
    @Test fun anIconLaunchIsAlwaysUndocked() { assertFalse(startDocked(null, true)); assertFalse(startDocked(true, true)) }
    @Test fun aRecreateKeepsTheSavedFlag() { assertTrue(startDocked(true, false)); assertFalse(startDocked(false, false)) }
    @Test fun onlyOtherAppsContentUrisArePickable() { assertTrue(pickable("content", "com.android.providers.media.documents", "app.hub.desk")); assertFalse(pickable("file", null, "app.hub.desk")); assertFalse(pickable("content", "app.hub.desk.fileprovider", "app.hub.desk")); assertFalse(pickable("content", null, "app.hub.desk")) }
    @Test fun aFreshInstallIsTheFace() = assertTrue(startDocked(null, false))
    @Test fun aRecreateWithNoSavedStateKeepsThePersistedMode() { assertTrue(startDocked(null, false, true)); assertFalse(startDocked(null, false, false)) }
    @Test fun theSavedFlagBeatsThePersistedOne() { assertFalse(startDocked(false, false, true)); assertTrue(startDocked(true, false, false)) }
    @Test fun framelessInTheHandOrWithoutCamera() {
        assertTrue(frameless(false, true)); assertTrue(frameless(false, false)); assertTrue(frameless(true, false)); assertFalse(frameless(true, true))
    }
    @Test fun dockedBackIsAlwaysTheFacesOwn() { assertEquals(BackRoute.DESK_BACK, backRoute(true, true)); assertEquals(BackRoute.DESK_BACK, backRoute(true, false)) }
    @Test fun handBackGoesBackThenToTheBackground() { assertEquals(BackRoute.PAGE_BACK, backRoute(false, true)); assertEquals(BackRoute.TASK_BACK, backRoute(false, false)) }
    @Test fun anIconTapOpensTheHandButRecentsAndOtherStartsDoNot() {
        val L = setOf("android.intent.category.LAUNCHER")
        assertTrue(launcherTap("android.intent.action.MAIN", L, 0))
        assertFalse(launcherTap("android.intent.action.MAIN", L, android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY))
        assertFalse(launcherTap("android.intent.action.VIEW", L, 0))
        assertFalse(launcherTap("android.intent.action.MAIN", null, 0))
    }
    @Test fun linksLeaveHubOnlyFromTheHand() {
        val h = "https://hub.test:8443"
        assertTrue(opensOutside("https://example.com/a", h, false)); assertTrue(opensOutside("mailto:a@b.c", h, false)); assertTrue(opensOutside("tel:123", h, false))
        assertFalse(opensOutside("https://example.com/a", h, true))
        assertFalse(opensOutside("$h/x", h, false)); assertFalse(opensOutside(h, h, false))
        assertTrue(opensOutside("https://hub.test:8443.evil.com/", h, false))
        for (u in listOf("intent://x", "file:///x", "javascript:1", "content://x")) assertFalse(opensOutside(u, h, false))
    }
    @Test fun aLoadCountsOnlyWhenItIsTheModesPageOnTheHubOrigin() {
        val h = "https://hub.test:8443"
        assertTrue(isTarget("$h/?desk=1", true, h)); assertFalse(isTarget("$h/", true, h))
        assertTrue(isTarget("$h/", false, h)); assertFalse(isTarget("$h/?desk=1", false, h))
        assertTrue(isTarget("https://hub.example:443/?desk=1", true, "https://hub.example")); assertTrue(isTarget("https://HUB.example/", false, "https://hub.example:443"))
        assertTrue(isTarget("$h/?a=1&desk=1", true, h)); assertFalse(isTarget("$h/?nodesk=1", true, h)); assertTrue(isTarget("$h/?nodesk=1", false, h))
        for (d in listOf(true, false)) for (u in listOf("file:///android_asset/offline.html", "file:///android_asset/nomic.html", "https://evil.test/?desk=1", "https://hub.test:9/")) assertFalse(isTarget(u, d, h))
    }
    @Test fun noMicPageOnlyWhenDockedAndMicRefused() {
        assertTrue(showsNoMic(true, false)); assertFalse(showsNoMic(false, false)); assertFalse(showsNoMic(true, true)); assertFalse(showsNoMic(false, true))
    }
    @Test fun brightnessIsTheFacesOnlyAndAsleepBeatsDimmed() {
        assertEquals(-1f, brightnessFor(false, true, true), 0f); assertEquals(-1f, brightnessFor(false, false, false), 0f)
        assertEquals(0.01f, brightnessFor(true, true, true), 0f); assertEquals(0.03f, brightnessFor(true, false, true), 0f); assertEquals(-1f, brightnessFor(true, false, false), 0f)
    }

    @Test fun undockAsksForThePinOnlyWhenThePhoneHasOne() {
        assertTrue(needsUnlock(on = false, unlocked = false, secure = true))
        assertFalse(needsUnlock(on = false, unlocked = true, secure = true))
        assertFalse(needsUnlock(on = false, unlocked = false, secure = false))
        assertFalse(needsUnlock(on = true, unlocked = false, secure = true))
    }

    @Test fun onlyANewInstallSkipsThePin() {
        assertTrue(neverUpdated(1000L, 1000L)); assertFalse(neverUpdated(1000L, 2000L))
    }

    @Test fun inTheHandOnlyServerErrorsShowTheOfflinePage() {
        assertTrue(offlineOnHttp(true, 404)); assertTrue(offlineOnHttp(false, 502)); assertFalse(offlineOnHttp(false, 404))
    }
}
