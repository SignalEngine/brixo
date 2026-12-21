package app.hub.desk

import android.view.Surface
import org.junit.Assert.assertEquals
import org.junit.Test

class CameraRotationTest {
    @Test fun `the camera turns with the display`() {
        for (r in listOf(Surface.ROTATION_0, Surface.ROTATION_90, Surface.ROTATION_180, Surface.ROTATION_270)) assertEquals(r, cameraRotation(r))
        assertEquals(Surface.ROTATION_0, cameraRotation(null))
    }
}
