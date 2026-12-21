package app.hub.desk

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PhotoPickerTest {
    @Test fun `only capture with image types opens the camera`() {
        assertTrue(wantsCamera(arrayOf("image/*"), true))
        assertTrue(wantsCamera(emptyArray(), true))
        assertTrue(wantsCamera(arrayOf("", " .jpg ", ".jpeg", ".png", ".webp", ".heic"), true))
        assertFalse(wantsCamera(arrayOf("image/*", "application/pdf"), true))
        assertFalse(wantsCamera(arrayOf("image/*"), false))
    }
}
