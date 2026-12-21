package app.hub.desk

import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.widget.TextView
import androidx.activity.ComponentActivity

// Health Connect's "why does this app want my data" screen.
class HealthRationaleActivity : ComponentActivity() {
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val pad = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 20f, resources.displayMetrics).toInt()
        setContentView(TextView(this).apply {
            text = "Brixo reads today's steps and last night's sleep to show them on the Health tile. Nothing else leaves your phone."
            textSize = 20f; setTextColor(Color.WHITE); setBackgroundColor(Color.BLACK); setPadding(pad, pad, pad, pad)
        })
    }
}
