package app.hub.desk

import android.Manifest
import android.content.Intent
import android.graphics.Color
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.text.format.DateFormat
import android.util.TypedValue
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import org.json.JSONObject
import java.util.Date
import kotlin.math.roundToInt

// "Phone alerts" (Life Hub's settings, This phone): switch the alerts on or off, send a test, see how the last one arrived.
class AlertsActivity : ComponentActivity() {
    private lateinit var pairFirst: View
    private lateinit var body: View
    private lateinit var status: TextView
    private lateinit var switch: Button
    private lateinit var problem: TextView
    private lateinit var notifyButton: Button
    private lateinit var late: TextView
    private lateinit var batteryButton: Button
    private lateinit var last: TextView
    private lateinit var repair: Button
    private lateinit var asks: TextView
    private lateinit var battery: View
    private lateinit var tests: View
    private lateinit var samsung: View
    private lateinit var testNow: Button
    private lateinit var testLater: Button
    private lateinit var testBlocked: TextView
    private lateinit var result: TextView
    private var testFailed = false
    private lateinit var spoken: View
    private lateinit var headphones: LinearLayout
    private lateinit var speak: Button
    private lateinit var spokenProblem: TextView
    private lateinit var spokenResult: TextView
    private var listed: List<String>? = null
    private var asking = false
    private var headphoneRow: (String, String) -> Unit = { _, _ -> }
    private var headphoneNote: (String) -> Unit = {}
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = refresh()
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = refresh()
    }
    private var tryingSince = 0L
    private val main = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() { refresh(); main.postDelayed(this, 1000) }
    }
    private val askNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { claim() }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        AlertService.channels(this)
        fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics).toInt()
        val pad = dp(20f)
        fun text(t: String, size: Float, color: Int = Color.WHITE) = TextView(this).apply { text = t; textSize = size; setTextColor(color); setPadding(0, 0, 0, pad) }
        fun button(t: String, tap: () -> Unit) = Button(this).apply { text = t; textSize = 20f; isAllCaps = false; minimumHeight = dp(48f); setOnClickListener { tap() } }
        fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        val col = column().apply { setPadding(pad, pad, pad, pad); setBackgroundColor(Color.BLACK) }
        col.addView(text("Phone alerts", 26f))
        pairFirst = column().apply {
            addView(text("Pair this phone first", 18f))
            addView(button("Pair this phone") { startActivity(Intent(this@AlertsActivity, PairActivity::class.java)) })
        }
        col.addView(pairFirst)
        val on = column()
        body = on
        status = text("", 18f); on.addView(status)
        repair = button("Pair this phone") { startActivity(Intent(this@AlertsActivity, PairActivity::class.java)) }
        on.addView(repair)
        asks = text("Android will ask two things: to send notifications and to run in the background.", 16f); on.addView(asks)
        switch = button("Turn on") { if (switchedOn() && !AlertService.refused(this)) { AlertService.turnOff(this); problem.text = ""; refresh() } else turnOn() }
        on.addView(switch)
        problem = text("", 16f); on.addView(problem)
        notifyButton = button("Open notification settings") { startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)) }
        on.addView(notifyButton)
        val power = column(); battery = power
        late = text("With the screen off, alerts can be late", 16f, 0xFFCCCCCC.toInt()); power.addView(late)
        batteryButton = button("Allow running in the background") { askBattery() }
        power.addView(batteryButton)
        on.addView(power)
        val testing = column(); tests = testing
        testNow = button("Send a test now") { test(0) }; testing.addView(testNow)
        testLater = button("Send a test in 5 minutes") { test(300) }; testing.addView(testLater)
        testBlocked = text("", 16f); testing.addView(testBlocked)
        result = text("", 16f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }; testing.addView(result)
        testing.addView(text("Lock the phone and put it away", 16f, 0xFFCCCCCC.toInt()))
        on.addView(testing)
        val clips = column(); spoken = clips
        clips.addView(text("Spoken alerts", 22f))
        clips.addView(text("Brixo reads some alerts out, only in the headphones you tick here.", 16f))
        headphones = column(); clips.addView(headphones)
        headphoneNote = { headphones.addView(text(it, 16f, 0xFFCCCCCC.toInt())) }
        headphoneRow = { key, label ->
            headphones.addView(CheckBox(this).apply {
                text = label; textSize = 18f; setTextColor(Color.WHITE); minimumHeight = dp(48f); minHeight = dp(48f)
                isChecked = key in AlertService.ticked(this@AlertsActivity)
                setOnCheckedChangeListener { _, on -> AlertService.tick(this@AlertsActivity, key, on); spokenProblem.text = ""; listed = null; refresh() }
            })
        }
        speak = button("Speak a test") { speakTest() }; clips.addView(speak)
        spokenProblem = text("", 16f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }; clips.addView(spokenProblem)
        spokenResult = text("", 16f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }; clips.addView(spokenResult)
        on.addView(clips)
        last = text("", 16f, 0xFFCCCCCC.toInt()); on.addView(last)
        val never = column(); samsung = never; on.addView(never)
        if (Build.MANUFACTURER.equals("samsung", ignoreCase = true)) {
            never.addView(text("Also add Brixo to Never sleeping apps: Settings, Battery, Background usage limits, Never sleeping apps", 16f, 0xFFCCCCCC.toInt()))
            val saver = Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS)
            val found = saver.resolveActivity(packageManager) != null
            val open = if (found) saver else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
            never.addView(button(if (found) "Open battery settings" else "Open app settings") { startActivity(open) })
        }
        col.addView(on)
        col.addView(button("Done") { finish() })
        setContentView(ScrollView(this).apply { setBackgroundColor(Color.BLACK); addView(col) })
    }

    override fun onResume() {
        super.onResume()
        AlertService.start(this)
        tryingSince = 0L
        getSystemService(AudioManager::class.java).registerAudioDeviceCallback(devices, main)
        tick.run()
    }

    override fun onPause() {
        main.removeCallbacks(tick)
        getSystemService(AudioManager::class.java).unregisterAudioDeviceCallback(devices)
        super.onPause()
    }

    private fun switchedOn() = AlertService.prefs(this).getBoolean(AlertService.ON, false)

    // Notifications first, then the claim, then the battery question.
    private fun turnOn() {
        problem.text = ""
        if (Build.VERSION.SDK_INT >= 33 && !AlertService.notifyOn(this)) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS) else claim()
    }

    private fun claim() {
        if (!AlertService.notifyOn(this)) { problem.text = NOTIFY_FIRST; refresh(); return }
        switch.isEnabled = false
        val hub = Server.alertHub // read once: a re-pairing during the claim must not mark the new Hub as on
        AlertService.call(this, "claim", JSONObject().put("name", Build.MODEL.take(40).ifBlank { "Phone" }), pairing = hub) { ok ->
            switch.isEnabled = true
            if (claimHolds(ok, hub, Server.alertHub)) {
                AlertService.claimed(this, hub!!)
                if (!exempt()) askBattery()
            } else if (!ok) problem.text = "It did not work. Check that Tailscale is on, then try again." // no answer, or refused
            refresh()
        }
    }

    private fun exempt() = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

    private fun askBattery() = startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))

    private fun test(inS: Int) {
        val p = AlertService.prefs(this)
        val due = System.currentTimeMillis() + inS * 1000L
        testFailed = false
        p.edit().putLong(AlertService.TEST_DUE, due).putBoolean(AlertService.TEST_LATER, inS > 0).apply()
        AlertService.call(this, "test", JSONObject().put("inS", inS)) { ok ->
            if (!ok && p.getLong(AlertService.TEST_DUE, 0) == due) { p.edit().remove(AlertService.TEST_DUE).apply(); testFailed = true }
            refresh()
        }
        refresh()
    }

    private fun speakTest() {
        spokenProblem.text = ""
        asking = true
        AlertService.ask(this, "test", JSONObject().put("inS", 0).put("spoken", true), seconds = 35) { code, error -> // the Hub gives the speech 30 s
            asking = false
            spokenProblem.text = when {
                code in 200..299 -> ""
                error == "no voice" -> "The Hub has no voice set up or its daily limit is used."
                error == "no headphones ticked" -> "Tick your headphones first."
                else -> "Could not reach the Hub. Try again."
            }
            refresh()
        }
        refresh()
    }

    // The rows are built again only when what is connected or ticked changes.
    private fun listHeadphones(): Boolean {
        val outputs = ClipPlayer.connected(getSystemService(AudioManager::class.java))
        val found = outputs.mapNotNull { ClipPlayer.headphone(it) }.map { it.key }.distinct()
        val nameless = outputs.any { (it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || it.type == AudioDeviceInfo.TYPE_BLE_HEADSET) && ClipPlayer.headphone(it) == null }
        val ticked = AlertService.ticked(this)
        val rows = found.map { it to it.substringAfter('|') } + (ticked - found.toSet()).sorted().map { it to "${it.substringAfter('|')}, not connected" }
        val now = rows.map { "${it.first} ${it.second}" } + "$nameless"
        if (now != listed) {
            listed = now
            headphones.removeAllViews()
            rows.forEach { headphoneRow(it.first, it.second) }
            if (nameless) headphoneNote("A Bluetooth device without a name")
            if (rows.isEmpty() && !nameless) headphoneNote("Connect your headphones to see them here.")
        }
        return found.any { it in ticked }
    }

    private fun refresh() {
        fun show(v: View, on: Boolean) { v.visibility = if (on) View.VISIBLE else View.GONE }
        fun say(v: TextView, t: String) { if (v.text.toString() != t) v.text = t }
        val paired = Server.alertHub != null
        show(pairFirst, !paired); show(body, paired)
        if (!paired) return
        val p = AlertService.prefs(this)
        val on = switchedOn()
        val refused = AlertService.refused(this)
        val own = Server.alertHub?.token == "" // no pairing: a new "Turn on" can work again by itself
        val ready = on && AlertService.connected && !refused
        val now = SystemClock.elapsedRealtime()
        if (!on || AlertService.connected) tryingSince = 0L else if (tryingSince == 0L) tryingSince = now
        say(status, when {
            refused && own -> "Life Hub refused this phone. Check that Tailscale is on, then turn on again."
            refused -> "Life Hub refused this phone. Pair again."
            ready -> "On. Connected."
            on && now - tryingSince >= 30_000 -> "On. Trying to reach the Hub. Check that Tailscale is on."
            on -> "On. Trying to reach the Hub."
            p.getBoolean(AlertService.TAKEN, false) -> "Off: another phone gets the alerts."
            else -> "Off."
        })
        say(switch, if (on && !refused) "Turn off" else "Turn on")
        if (problem.text.toString() == NOTIFY_FIRST && AlertService.notifyOn(this)) problem.text = ""
        show(problem, problem.text.isNotEmpty())
        show(notifyButton, problem.text.toString() == NOTIFY_FIRST)
        show(repair, refused); show(switch, !refused || own); show(battery, !refused); show(tests, !refused); show(samsung, !refused)
        show(asks, !on && !refused)
        show(late, on && !exempt()); show(batteryButton, on && !exempt())
        testNow.isEnabled = ready; testLater.isEnabled = ready
        say(testBlocked, if (!on) "Turn on alerts first" else "Waiting for the Hub")
        show(testBlocked, !ready)
        show(spoken, on && !refused)
        speak.isEnabled = listHeadphones() && ready && !asking
        show(spokenProblem, spokenProblem.text.isNotEmpty())
        val clip = p.getString(AlertService.CLIP_RESULT, null)
        say(spokenResult, if (clip == null) "" else "${clipLine(clip, p.getString(AlertService.CLIP_ON, "").orEmpty())} (${DateFormat.getTimeFormat(this).format(Date(p.getLong(AlertService.CLIP_AT, 0)))})")
        show(spokenResult, clip != null)
        val due = p.getLong(AlertService.TEST_DUE, 0)
        val line = AlertRules.testLine(due, p.getBoolean(AlertService.TEST_LATER, false), p.getLong(AlertService.LAST_AT, 0), System.currentTimeMillis(), testFailed)
        say(result, when (line) {
            TestLine.NONE -> ""
            TestLine.SENDING -> "Sending a test"
            TestLine.SET -> "Test set for ${DateFormat.getTimeFormat(this).format(Date(due))}. Lock the phone now."
            TestLine.MISSED -> "The test did not arrive through Brixo. Check that Tailscale is on, then try again."
            TestLine.FAILED -> "Could not reach the Hub. Try again."
        })
        show(result, line != TestLine.NONE)
        val at = p.getLong(AlertService.LAST_AT, 0)
        val seconds = (p.getLong(AlertService.LAST_DELAY, 0).coerceAtLeast(0) / 1000.0).roundToInt()
        say(last, if (at == 0L) "No alerts yet" else "Last alert arrived in $seconds s, screen ${if (p.getBoolean(AlertService.LAST_SCREEN, false)) "on" else "off"}")
    }

    private fun clipLine(result: String, on: String) = when (result.substringBefore(':')) {
        "played" -> "Played in $on"
        "no-headphones" -> "No ticked headphones were connected"
        "stopped" -> "Stopped"
        "busy" -> "The phone was busy"
        "late" -> "Too late to read out"
        else -> "It could not play" + result.substringAfter(':', "").let { if (it.isEmpty()) "" else " ($it)" }
    }

    private companion object {
        const val NOTIFY_FIRST = "Allow notifications first"
    }
}
