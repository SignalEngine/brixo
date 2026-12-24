package app.hub.desk

import android.media.AudioDeviceInfo
import java.net.URI

// What the alerts screen says about a test.
enum class TestLine { NONE, SENDING, SET, MISSED, FAILED }

// A headphone a spoken alert may play in. key = kind|name; one headset can be listed twice, with two ids.
data class Headphone(val type: Int, val key: String, val id: Int = 0)

// Silent until Android says the sound goes to the ticked headphones; silent and over the moment it goes anywhere else.
class ClipRoute(private val target: String) {
    enum class Event { ON_TARGET, ELSEWHERE, TIMEOUT, NOISY }
    enum class Action { WAIT, UNMUTE, FAIL, STOP }

    private var heard = false

    // The same key, any id: one headset can be listed twice. Null = no headphone.
    fun routed(key: String?): Action = step(if (key == target) Event.ON_TARGET else Event.ELSEWHERE)

    fun ticked(keys: Set<String>) = target in keys

    fun step(e: Event): Action = when (e) {
        Event.ON_TARGET -> if (heard) Action.WAIT else { heard = true; Action.UNMUTE }
        Event.ELSEWHERE -> if (heard) Action.STOP else Action.WAIT
        Event.TIMEOUT -> if (heard) Action.WAIT else Action.FAIL
        Event.NOISY -> Action.STOP
    }
}

// The rules of the phone alerts (AlertService), as plain values so JUnit can hold them.
object AlertRules {
    const val OPEN = "app.hub.desk.OPEN_ALERT"
    const val PATH = "path"
    const val CHAT = "/?lily=1"
    const val LOCK_MS = 180_000L       // how long the phone is held awake to reconnect
    const val STALE_MS = 150_000L      // the Hub beats every 45 s
    private const val STEADY_MS = 60_000L
    private const val SEEN_MAX = 200
    private const val TEST_WAIT_MS = 60_000L
    private val STEPS_S = listOf(5, 10, 15, 20, 30, 45, 60)

    // The wait before try number `tries`, or null: stop dialling until the watchdog, the network or a screen asks again.
    fun nextDelayMs(tries: Int, now: Long, deadline: Long): Long? = STEPS_S.getOrNull(tries)?.let { it * 1000L }?.takeIf { now + it <= deadline }
    fun triesAfter(tries: Int, openedAt: Long?, now: Long) = if (openedAt != null && now - openedAt >= STEADY_MS) 0 else tries
    fun stale(lastFrame: Long, now: Long) = now - lastFrame >= STALE_MS

    // The alerts already shown, so one sent twice rings once.
    // at: a new Hub database counts its ids from 1 again.
    fun key(hub: String, id: Int, at: Long) = "$hub#$id#$at"
    fun remember(seen: List<String>, key: String) = (seen - key + key).takeLast(SEEN_MAX)

    private const val CLIP_LATE_MS = 10 * 60_000L

    fun cleanName(name: CharSequence?): String = name?.toString().orEmpty().filterNot { it == '\t' || it == '\n' || it == '\r' }.take(60)

    // Null = never play here: a speaker, a call route, or a Bluetooth device with no name of its own. model = Build.MODEL.
    fun headphoneKey(type: Int, name: CharSequence?, model: String): String? = when (type) {
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET -> cleanName(name).takeIf { it.isNotBlank() && it != model }?.let { "bt|$it" }
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET -> "wired|Wired headphones"
        AudioDeviceInfo.TYPE_USB_HEADSET -> "usb|USB headphones"
        else -> null
    }

    // The connected headphone to play in: a ticked one, Bluetooth before wired before USB.
    fun pick(connected: List<Headphone>, ticked: Set<String>): Headphone? = connected.filter { it.key in ticked }.minByOrNull {
        when (it.type) {
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> 0
            AudioDeviceInfo.TYPE_BLE_HEADSET -> 1
            AudioDeviceInfo.TYPE_USB_HEADSET -> 3
            else -> 2
        }
    }

    // A clip older than 10 minutes is text only.
    fun mayPlay(at: Long, now: Long) = now - at <= CLIP_LATE_MS

    fun mayRun(hub: String?, on: Boolean, onFor: String?) = on && hub != null && hub == onFor

    // due: when the test was to arrive (0 = none asked). Any alert after it counts as arrived.
    fun testLine(due: Long, later: Boolean, lastAt: Long, now: Long, failed: Boolean) = when {
        failed -> TestLine.FAILED
        due == 0L || lastAt > due -> TestLine.NONE
        now >= due + TEST_WAIT_MS -> TestLine.MISSED
        later -> TestLine.SET
        else -> TestLine.SENDING
    }

    // A path on the Hub itself, or the chat. MainActivity is exported, so any app can send it a path.
    fun safePath(hub: String, path: String?): String {
        if (path == null || !path.startsWith("/") || path.startsWith("//") || '\\' in path) return CHAT
        return try {
            val to = URI(hub + path); val from = URI(hub)
            if (to.scheme == from.scheme && to.rawAuthority == from.rawAuthority) path else CHAT
        } catch (_: Exception) { CHAT }
    }
}
