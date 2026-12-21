package app.hub.desk

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.lang.reflect.Proxy

class FaceStyleTest {
    // SharedPreferences over a map: only getString, edit, putString and apply are used.
    private fun prefs(m: MutableMap<String, String?> = mutableMapOf()): SharedPreferences {
        val editor = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences.Editor::class.java)) { self, method, a ->
            when (method.name) { "putString" -> { m[a[0] as String] = a[1] as String?; self }; "apply" -> null; else -> error(method.name) }
        } as SharedPreferences.Editor
        return Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences::class.java)) { _, method, a ->
            when (method.name) { "getString" -> m[a[0]] ?: a[1]; "edit" -> editor; else -> error(method.name) }
        } as SharedPreferences
    }

    @Test fun `the style is full until one is saved, and round-trips`() {
        val p = prefs()
        assertEquals("full", FaceStyle.read(p))
        FaceStyle.save(p, FaceStyle.EYES); assertEquals("eyes", FaceStyle.read(p))
        FaceStyle.save(p, FaceStyle.FULL); assertEquals("full", FaceStyle.read(p))
        assertEquals("full", FaceStyle.read(prefs(mutableMapOf("style" to "mouthless"))))
    }

    // The face follows the phone sideways without being recreated (the page must not reload); every other screen stays upright.
    @Test fun `only the face screen turns with the phone, and a turn does not recreate it`() {
        val activities = Regex("<activity\\s[^>]*>").findAll(File("src/main/AndroidManifest.xml").readText()).map { it.value }.toList()
        assertEquals(8, activities.size) // an <activity-alias> is not a screen
        for (a in activities) assertTrue(a, a.contains("android:screenOrientation=\"${if (a.contains("\".MainActivity\"")) "sensor" else "portrait"}\""))
        val face = activities.single { it.contains("\".MainActivity\"") }
        val handled = Regex("android:configChanges=\"([^\"]*)\"").find(face)!!.groupValues[1].split("|")
        assertTrue(handled.toString(), handled.containsAll(listOf("orientation", "screenSize")))
    }
}
