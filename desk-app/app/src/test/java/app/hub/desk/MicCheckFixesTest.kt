package app.hub.desk

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

// The mic tests of Brixo's SetupFixesTest. An Activity cannot be built in a JVM test, so its rules are read from the source.
class MicCheckFixesTest {
    private val screen = File("src/main/java/app/hub/desk/MicTestActivity.kt").readText()

    @Test fun theMicResultComparesWithTheSetupSavedBeforeThePick() {
        val had = screen.indexOf("had = saved()")
        assertTrue("read before the pick is committed", had >= 0 && had < screen.indexOf("e.commit()"))
        assertTrue(screen.contains("results(r, had)"))
    }

    @Test fun aRunThatMeasuredNoRowIsNotCalledAMissedStop() {
        assertEquals(MicOutcome.NOT_MEASURED, MicSetups.outcome(listOf(null, null)))
        assertEquals(MicOutcome.NOT_MEASURED, MicSetups.outcome(emptyList()))
        assertEquals(MicOutcome.NONE_HEARD, MicSetups.outcome(listOf(null, 0)))
        assertEquals(MicOutcome.HEARD, MicSetups.outcome(listOf(null, 1)))
    }

    // Differs from Brixo: no result without a pick may touch the saved setup, an older kind of setup included.
    @Test fun aRunWithNoPickKeepsTheSavedSetup() {
        val r = screen.substringAfter("private fun results(").substringBefore("// ---- leaving")
        assertTrue(r.contains("outcome == MicOutcome.NOT_MEASURED -> \"I couldn't test the mics just now"))
        assertTrue(!r.contains("getSharedPreferences") && !r.contains(".remove("))
        assertTrue(screen.substringBefore("private fun results(").substringAfter("had = saved()").substringBefore("shown = result").trim().startsWith("if (!result.isNull(\"pick\")) {"))
    }

    @Test fun partOneRecordsOnlyAsLongAsTheLineTakesToRead() {
        assertEquals(MicPlan.PASSAGE.split(" ").size * 400 + 1500, MicPlan.PART1_MS)
        assertTrue(MicPlan.PART1_MS in 4000..6000)
    }

    @Test fun backGoesToTheFace() {
        val s = screen.substringAfter("override fun onCreate").substringBefore("override fun dispatchTouchEvent")
        assertTrue(s.contains("override fun handleOnBackPressed() { if (running) cancelRun(); toFace() }"))
    }
}
