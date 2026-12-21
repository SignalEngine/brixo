package app.hub.desk

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.widget.EditText

// Every text box: the fullscreen black theme draws a light box, and white text on it cannot be read.
fun EditText.darkInput() {
    val dp = resources.displayMetrics.density
    background = GradientDrawable().apply { setColor(0xFF2A2A2A.toInt()); cornerRadius = 8 * dp }
    val pad = (12 * dp).toInt()
    setPadding(pad, pad, pad, pad)
    setTextColor(Color.WHITE)
    setHintTextColor(Color.GRAY)
}
