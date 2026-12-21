package app.hub.desk

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelFreePolicyTest {
    @Test fun `model-free never makes wake models available`() {
        assertFalse(ModelFreePolicy.wakeModelsAvailable(true))
        assertTrue(ModelFreePolicy.wakeModelsAvailable(false))
    }

    @Test fun `model-free mic is closed idle and opens only for a docked active session or explicit test`() {
        assertFalse(ModelFreePolicy.keepReader(true, docked = true, muted = false, testing = false, sessionActive = false))
        assertTrue(ModelFreePolicy.keepReader(true, docked = true, muted = false, testing = false, sessionActive = true))
        assertTrue(ModelFreePolicy.keepReader(true, docked = true, muted = false, testing = true, sessionActive = false))
        assertFalse(ModelFreePolicy.keepReader(true, docked = false, muted = false, testing = false, sessionActive = true))
        assertFalse(ModelFreePolicy.keepReader(true, docked = true, muted = true, testing = false, sessionActive = true))
    }

    @Test fun `normal profile keeps its docked idle reader`() {
        assertTrue(ModelFreePolicy.keepReader(false, docked = true, muted = false, testing = false, sessionActive = false))
    }
}
