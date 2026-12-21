package app.hub.desk

import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.util.TypedValue
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.HealthConnectFeatures
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch

// "Connect Health" (long-press the Hub Desk icon): asks Health Connect for steps and sleep, shows how the last send went, or opens the Play Store when Health Connect is missing.
class HealthActivity : ComponentActivity() {
    private lateinit var connect: Button
    private lateinit var status: TextView
    private lateinit var pairAgain: Button
    private lateinit var install: TextView
    private lateinit var installButton: Button
    private lateinit var battery: TextView
    private lateinit var batteryButton: Button
    private lateinit var help: TextView
    // Worked out when the button is tapped, not stored by the async refresh: an early tap would ask without the background permission.
    private fun backgroundReadable() = runCatching { HealthConnectClient.getOrCreate(this).features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE }.getOrDefault(false)
    private fun wanted(): Set<String> = if (backgroundReadable()) HealthSync.PERMISSIONS + HealthSync.BACKGROUND else HealthSync.PERMISSIONS
    private val ask = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { HealthSync.schedule(this); lifecycleScope.launch { HealthSync.now(this@HealthActivity).join(); refresh() } }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val pad = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 20f, resources.displayMetrics).toInt()
        fun text(t: String, size: Float, color: Int = Color.WHITE) = TextView(this).apply { text = t; textSize = size; setTextColor(color); setPadding(0, 0, 0, pad) }
        fun button(t: String) = Button(this).apply { text = t; textSize = 20f; isAllCaps = false }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad); setBackgroundColor(Color.BLACK) }
        col.addView(text("Connect Health", 26f))
        help = text("Brixo reads steps and sleep from Health Connect. With two phones, the bigger step count for the day is kept. Steps come from Health Connect: on Samsung, turn on Samsung Health → Settings → Health Connect sync.", 16f, 0xFFCCCCCC.toInt())
        col.addView(help)
        status = text("", 18f)
        col.addView(status)
        pairAgain = button("Pair again").apply { setOnClickListener { startActivity(Intent(this@HealthActivity, PairActivity::class.java)) } }
        col.addView(pairAgain)
        install = text("Install Health Connect from Google Play, then come back.", 16f)
        col.addView(install)
        installButton = button("Open Google Play").apply {
            setOnClickListener {
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata"))) }
                catch (e: ActivityNotFoundException) { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata"))) }
            }
        }
        col.addView(installButton)
        connect = button("Connect Health").apply { setOnClickListener { ask.launch(wanted()) } }
        col.addView(connect)
        battery = text("If steps stop updating, set Brixo's battery use to Unrestricted (Samsung: also remove Brixo from Sleeping apps).", 16f, 0xFFCCCCCC.toInt())
        col.addView(battery)
        batteryButton = button("Open battery settings").apply { setOnClickListener { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) } }
        col.addView(batteryButton)
        col.addView(button("Done").apply { setOnClickListener { finish() } }) // back to the app, which opens on the menu
        setContentView(android.widget.ScrollView(this).apply { setBackgroundColor(Color.BLACK); addView(col) })
    }

    // On resume: Health Connect may have been installed from the Play Store a moment ago, or a permission taken back.
    override fun onResume() {
        super.onResume()
        refresh()
    }

    private fun refresh() {
        val has = HealthSync.installed(this)
        fun show(v: View, on: Boolean) { v.visibility = if (on) View.VISIBLE else View.GONE }
        show(install, !has); show(installButton, !has); show(connect, has); show(status, has)
        show(pairAgain, false)
        val asleepBattery = !getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        show(battery, asleepBattery); show(batteryButton, asleepBattery)
        if (!has) return
        lifecycleScope.launch {
            // Read each time: this also runs right after the permission screen, and the owner may have taken a permission back.
            val client = HealthConnectClient.getOrCreate(this@HealthActivity)
            val granted = runCatching { client.permissionController.getGrantedPermissions() }.getOrDefault(emptySet())
            val background = runCatching { client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE }.getOrDefault(false)
            connect.text = if (granted.containsAll(HealthSync.PERMISSIONS)) "Health connected" else "Connect Health"
            val base = "Brixo reads steps and sleep from Health Connect. With two phones, the bigger step count for the day is kept. Steps come from Health Connect: on Samsung, turn on Samsung Health → Settings → Health Connect sync."
            help.text = if (granted.containsAll(HealthSync.PERMISSIONS) && workerMayRead(granted, background)) "$base Steps update about every 30 minutes." else base
            val line = healthStatus(granted, background, HealthSync.last(this@HealthActivity))
            status.text = line
            show(pairAgain, line.endsWith("Pair again."))
        }
    }
}
