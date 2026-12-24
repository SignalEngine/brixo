package app.hub.desk

import android.media.AudioDeviceInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertRulesTest {
    private val hub = "https://hub.example.ts.net:8443"

    @Test fun `the retry steps, then no more`() {
        assertEquals(listOf(5_000L, 10_000L, 15_000L, 20_000L, 30_000L, 45_000L, 60_000L), (0..6).map { AlertRules.nextDelayMs(it, now = 0, deadline = 1_000_000) })
        assertNull(AlertRules.nextDelayMs(7, now = 0, deadline = 1_000_000))
    }

    @Test fun `no step runs past the end of the lock`() {
        assertEquals(5_000L, AlertRules.nextDelayMs(0, now = 175_000, deadline = 180_000))
        assertNull(AlertRules.nextDelayMs(0, now = 175_001, deadline = 180_000))
        assertEquals(180_000L, AlertRules.LOCK_MS)
    }

    @Test fun `a connection of 60 s or more starts the steps again`() {
        assertEquals(4, AlertRules.triesAfter(4, openedAt = null, now = 100_000))
        assertEquals(4, AlertRules.triesAfter(4, openedAt = 40_001, now = 100_000))
        assertEquals(0, AlertRules.triesAfter(4, openedAt = 40_000, now = 100_000))
    }

    @Test fun `stale after 150 s with no frame`() {
        assertFalse(AlertRules.stale(lastFrame = 1_000, now = 150_999))
        assertTrue(AlertRules.stale(lastFrame = 1_000, now = 151_000))
    }

    @Test fun `the last 200 ids, keyed with the Hub address`() {
        var seen = emptyList<String>()
        for (i in 1..201) seen = AlertRules.remember(seen, AlertRules.key(hub, i, 5))
        assertEquals(200, seen.size)
        assertFalse(AlertRules.key(hub, 1, 5) in seen)
        assertTrue(AlertRules.key(hub, 2, 5) in seen)
        assertFalse(AlertRules.key(hub, 2, 6) in seen)
        assertFalse(AlertRules.key("https://other.example", 2, 5) in seen)
        assertEquals(seen.size, AlertRules.remember(seen, AlertRules.key(hub, 2, 5)).size)
    }

    @Test fun `a path on the Hub passes with its query`() {
        for (p in listOf("/", "/?lily=1", "/?tile=russian&round=1", "/reading/3")) assertEquals(p, p, AlertRules.safePath(hub, p))
    }

    @Test fun `anything else opens the chat`() {
        for (p in listOf(null, "", "//evil", "/\\evil", "/a\\b", "https://evil", "evil", "@evil", "/a b")) assertEquals("$p", "/?lily=1", AlertRules.safePath(hub, p))
    }

    @Test fun `no test asked for, no result line`() {
        assertEquals(TestLine.NONE, AlertRules.testLine(due = 0, later = false, lastAt = 0, now = 1_000, failed = false))
    }

    @Test fun `a test now is sending, then hidden or missed`() {
        fun line(now: Long, lastAt: Long = 0) = AlertRules.testLine(due = 1_000, later = false, lastAt = lastAt, now = now, failed = false)
        assertEquals(TestLine.SENDING, line(now = 1_000))
        assertEquals(TestLine.SENDING, line(now = 60_999, lastAt = 1_000)) // an alert from before the tap does not count
        assertEquals(TestLine.MISSED, line(now = 61_000, lastAt = 1_000))
        assertEquals(TestLine.NONE, line(now = 2_000, lastAt = 1_001))
        assertEquals(TestLine.NONE, line(now = 90_000, lastAt = 80_000)) // late is still arrived
    }

    @Test fun `a test in 5 minutes is set, then hidden or missed`() {
        fun line(now: Long, lastAt: Long = 0) = AlertRules.testLine(due = 300_000, later = true, lastAt = lastAt, now = now, failed = false)
        assertEquals(TestLine.SET, line(now = 0))
        assertEquals(TestLine.SET, line(now = 200_000, lastAt = 100_000)) // another alert before the due time
        assertEquals(TestLine.SET, line(now = 359_999))
        assertEquals(TestLine.MISSED, line(now = 360_000))
        assertEquals(TestLine.NONE, line(now = 301_000, lastAt = 300_500))
    }

    @Test fun `a call the Hub did not accept`() {
        assertEquals(TestLine.FAILED, AlertRules.testLine(due = 0, later = false, lastAt = 0, now = 1_000, failed = true))
    }
    @Test fun `switched on for one Hub only`() {
        assertTrue(AlertRules.mayRun(hub = "a", on = true, onFor = "a"))
        assertFalse(AlertRules.mayRun(hub = "b", on = true, onFor = "a"))
        assertFalse(AlertRules.mayRun(hub = null, on = true, onFor = "a"))
        assertFalse(AlertRules.mayRun(hub = "a", on = false, onFor = "a"))
    }

    private fun key(type: Int, name: String?) = AlertRules.headphoneKey(type, name, "SM-F966B")

    @Test fun `only headphone types give a key`() {
        for (t in listOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET)) assertEquals("bt|Made-up Buds", key(t, "Made-up Buds"))
        for (t in listOf(AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET)) assertEquals("wired|Wired headphones", key(t, "SM-F966B"))
        assertEquals("usb|USB headphones", key(AudioDeviceInfo.TYPE_USB_HEADSET, ""))
        for (t in listOf(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, AudioDeviceInfo.TYPE_BUILTIN_EARPIECE, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_SPEAKER, AudioDeviceInfo.TYPE_BLE_BROADCAST, AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_HDMI, AudioDeviceInfo.TYPE_DOCK)) assertNull("type $t", key(t, "Made-up Buds"))
    }

    @Test fun `a Bluetooth device with no usable name is not offered`() {
        for (n in listOf(null, "", "  ", "\t\n", "SM-F966B")) assertNull("$n", key(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, n))
    }

    @Test fun `names lose tabs and newlines and stop at 60`() {
        assertEquals("AB C", AlertRules.cleanName("A\tB\n C\r"))
        assertEquals("x".repeat(60), AlertRules.cleanName("x".repeat(61)))
        assertEquals("", AlertRules.cleanName(null))
    }

    private val buds = "bt|Made-up Buds"
    private fun dev(type: Int, name: String, id: Int) = Headphone(type, key(type, name)!!, id)

    @Test fun `only a ticked headphone is picked`() {
        val watch = dev(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, "Made-up Watch", 1)
        val mine = dev(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, "Made-up Buds", 2)
        assertNull(AlertRules.pick(listOf(watch), setOf(buds)))
        assertNull(AlertRules.pick(listOf(watch, mine), emptySet()))
        assertEquals(mine, AlertRules.pick(listOf(watch, mine), setOf(buds)))
    }

    @Test fun `A2DP, then BLE, then wired, then USB, first in the list`() {
        val usb = dev(AudioDeviceInfo.TYPE_USB_HEADSET, "", 1)
        val wired = dev(AudioDeviceInfo.TYPE_WIRED_HEADSET, "", 2)
        val wired2 = dev(AudioDeviceInfo.TYPE_WIRED_HEADPHONES, "", 3)
        val ble = dev(AudioDeviceInfo.TYPE_BLE_HEADSET, "Made-up Buds", 4)
        val a2dp = dev(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, "Made-up Buds", 5)
        val all = setOf(buds, usb.key, wired.key)
        assertEquals(ble.key, a2dp.key)
        assertEquals(a2dp, AlertRules.pick(listOf(usb, wired, ble, a2dp), all))
        assertEquals(ble, AlertRules.pick(listOf(usb, wired, ble), all))
        assertEquals(wired, AlertRules.pick(listOf(usb, wired, wired2), all))
        assertEquals(usb, AlertRules.pick(listOf(usb), all))
    }

    @Test fun `a clip plays for 10 minutes, no longer`() {
        assertTrue(AlertRules.mayPlay(at = 1_000, now = 601_000))
        assertFalse(AlertRules.mayPlay(at = 1_000, now = 601_001))
        assertTrue(AlertRules.mayPlay(at = 9_000_000, now = 1_000)) // a negative age is 0
    }

    private fun route(vararg e: ClipRoute.Event) = ClipRoute(buds).let { r -> e.map { r.step(it) } }

    @Test fun `silent until the route is read back as the headphones`() {
        assertEquals(listOf(ClipRoute.Action.WAIT, ClipRoute.Action.WAIT, ClipRoute.Action.UNMUTE, ClipRoute.Action.WAIT, ClipRoute.Action.WAIT),
            route(ClipRoute.Event.ELSEWHERE, ClipRoute.Event.ELSEWHERE, ClipRoute.Event.ON_TARGET, ClipRoute.Event.ON_TARGET, ClipRoute.Event.TIMEOUT))
    }

    @Test fun `only the ticked key opens the volume, and any other stops it`() {
        for (other in listOf(null, "bt|Made-up Speaker", "usb|USB headphones")) assertEquals("$other", ClipRoute.Action.WAIT, ClipRoute(buds).routed(other))
        val r = ClipRoute(buds)
        assertTrue(r.ticked(setOf(buds, "usb|USB headphones"))); assertFalse(r.ticked(setOf("usb|USB headphones")))
        assertEquals(ClipRoute.Action.UNMUTE, r.routed(buds))
        assertEquals(ClipRoute.Action.STOP, r.routed("bt|Made-up Speaker"))
    }

    @Test fun `never confirmed is failed`() {
        assertEquals(listOf(ClipRoute.Action.WAIT, ClipRoute.Action.FAIL), route(ClipRoute.Event.ELSEWHERE, ClipRoute.Event.TIMEOUT))
    }

    @Test fun `leaving the headphones, or the noisy broadcast, stops`() {
        assertEquals(ClipRoute.Action.STOP, route(ClipRoute.Event.ON_TARGET, ClipRoute.Event.ELSEWHERE).last())
        assertEquals(ClipRoute.Action.STOP, route(ClipRoute.Event.ON_TARGET, ClipRoute.Event.NOISY).last())
        assertEquals(ClipRoute.Action.STOP, route(ClipRoute.Event.NOISY).last())
    }
}
