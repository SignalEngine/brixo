package app.hub.desk

import android.content.Context
import android.content.SharedPreferences

// "Face style": eyes and mouth (the default), or eyes only for the electronic head. Kept on the phone; the face page asks for it.
object FaceStyle {
    const val FULL = "full"
    const val EYES = "eyes"
    private const val KEY = "style"
    fun prefs(c: Context): SharedPreferences = c.getSharedPreferences("face", Context.MODE_PRIVATE)
    fun read(p: SharedPreferences): String = if (p.getString(KEY, null) == EYES) EYES else FULL
    fun save(p: SharedPreferences, style: String) { p.edit().putString(KEY, style).apply() }
}
