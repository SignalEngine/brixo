package app.hub.desk

import android.content.res.ColorStateList
import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.view.View
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.TextView
import androidx.activity.ComponentActivity

// "Face style" (Life Hub settings, or long-press the Hub Desk icon): two rows. A tap saves at once; Back returns to the face, which reads it on resume.
class FaceStyleActivity : ComponentActivity() {
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val pad = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 20f, resources.displayMetrics).toInt()
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad); setBackgroundColor(Color.BLACK) }
        col.addView(TextView(this).apply { text = "Face style"; textSize = 26f; setTextColor(Color.WHITE); setPadding(0, 0, 0, pad) })
        val prefs = FaceStyle.prefs(this)
        val group = RadioGroup(this)
        val rows = listOf(FaceStyle.FULL to "Eyes and mouth", FaceStyle.EYES to "Eyes only (for the electronic head)").map { (style, label) ->
            style to RadioButton(this).apply { id = View.generateViewId(); text = label; textSize = 20f; setTextColor(Color.WHITE); buttonTintList = ColorStateList.valueOf(Color.WHITE); setPadding(pad / 2, pad, 0, pad) }
        }
        rows.forEach { group.addView(it.second) }
        group.check(rows.first { it.first == FaceStyle.read(prefs) }.second.id)
        group.setOnCheckedChangeListener { _, checked -> rows.firstOrNull { it.second.id == checked }?.let { FaceStyle.save(prefs, it.first) } }
        col.addView(group)
        setContentView(col)
    }
}
