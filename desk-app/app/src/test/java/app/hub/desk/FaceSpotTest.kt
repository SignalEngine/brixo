package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Test

class FaceSpotTest {
    @Test fun `eyes in the middle are straight ahead, the point between them is kept`() {
        val s = faceSpot(0.45f, 0.4f, 0.55f, 0.4f, 320, 427)
        assertEquals(0f, s.x, 1e-6f); assertEquals(0.5f, s.atX, 1e-6f); assertEquals(0.4f, s.atY, 1e-6f)
    }
    @Test fun `a face on the frame's left is on the screen's right (not mirrored)`() {
        assertEquals(0.6f, faceSpot(0.15f, 0.3f, 0.25f, 0.3f, 320, 427).x, 1e-6f)
        assertEquals(-1f, faceSpot(1.1f, 0.3f, 1.2f, 0.3f, 320, 427).x, 1e-6f) // a keypoint past the edge is clamped
    }
    @Test fun `the brow is half an eye distance above the eyes, in pixels, as a fraction of the height`() {
        // eyes 32 px apart on a 320 x 400 frame: the brow is 16 px = 0.04 of the height above them
        assertEquals(0.5f - 0.04f, faceSpot(0.45f, 0.5f, 0.55f, 0.5f, 320, 400).browY, 1e-6f)
        // a tilted head: the distance is the true length (30 x 40 px = 50 px apart)
        assertEquals(0.5f - 25f / 400f, faceSpot(0.5f, 0.45f, 0.59375f, 0.55f, 320, 400).browY, 1e-5f)
    }
}
