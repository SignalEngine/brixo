package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

class HealthBodyTest {
    private val day = LocalDate.parse("2026-12-08")
    @Test fun emptyValuesAreNullNeverZero() =
        assertEquals("""{"connected":true,"day":"2026-12-08","steps":null,"sleep":null}""", healthBody(true, day, null, null))
    @Test fun stepsAndSleep() = assertEquals(
        """{"connected":true,"day":"2026-12-08","steps":0,"sleep":{"start":"2026-12-07T23:10:00Z","end":"2026-12-08T06:30:00Z","minutes":432}}""",
        healthBody(true, day, 0, Night(Instant.parse("2026-12-07T23:10:00Z"), Instant.parse("2026-12-08T06:30:00Z"), 432)))

    private val london = ZoneId.of("Europe/London")
    private fun s(start: String, end: String) = Instant.parse(start) to Instant.parse(end)
    @Test fun lastNightSumsTheSessionsThatEndToday() = assertEquals(
        Night(Instant.parse("2026-12-07T22:00:00Z"), Instant.parse("2026-12-08T09:00:00Z"), 450),
        lastNight(listOf(s("2026-12-07T22:00:00Z", "2026-12-08T05:00:00Z"), s("2026-12-08T08:30:00Z", "2026-12-08T09:00:00Z")), day, london))
    @Test fun lastNightLeavesOutYesterdayEveningAndThisAfternoon() = assertNull(
        lastNight(listOf(s("2026-12-07T21:00:00Z", "2026-12-07T23:00:00Z"), s("2026-12-08T13:30:00Z", "2026-12-08T14:30:00Z")), day, london))
    @Test fun overlappingSessionsCountOnce() = assertEquals( // a watch and a phone both record the night
        420L, lastNight(listOf(s("2026-12-07T23:00:00Z", "2026-12-08T05:00:00Z"), s("2026-12-07T23:30:00Z", "2026-12-08T06:00:00Z"), s("2026-12-08T00:00:00Z", "2026-12-08T01:00:00Z")), day, london)!!.minutes)
    @Test fun aSessionLongerThan26HoursIsClippedToStartAtTheCut() = assertEquals( // the brain refuses more
        Night(Instant.parse("2026-12-07T03:00:00Z"), Instant.parse("2026-12-08T05:00:00Z"), 26 * 60), lastNight(listOf(s("2026-12-05T00:00:00Z", "2026-12-08T05:00:00Z")), day, london))
    @Test fun anOldSessionIsDropped() = assertEquals( // a 3-day record next to a real night: the night stands alone
        Night(Instant.parse("2026-12-08T03:00:00Z"), Instant.parse("2026-12-08T05:00:00Z"), 120), lastNight(listOf(s("2026-12-05T00:00:00Z", "2026-12-08T01:00:00Z"), s("2026-12-08T03:00:00Z", "2026-12-08T05:00:00Z")), day, london))
    @Test fun aSessionStartingExactly26HoursBeforeIsKept() = assertEquals(
        Night(Instant.parse("2026-12-07T03:00:00Z"), Instant.parse("2026-12-08T05:00:00Z"), 26 * 60), lastNight(listOf(s("2026-12-07T03:00:00Z", "2026-12-08T05:00:00Z")), day, london))
    @Test fun aNightWithA3HourWakeGapIsKeptWhole() = assertEquals(
        Night(Instant.parse("2026-12-07T22:00:00Z"), Instant.parse("2026-12-08T09:00:00Z"), 480), lastNight(listOf(s("2026-12-07T22:00:00Z", "2026-12-08T02:00:00Z"), s("2026-12-08T05:00:00Z", "2026-12-08T09:00:00Z")), day, london))
    @Test fun aRefusedPostIsLogged() {
        assertEquals("health post refused: 401", postRefused(401))
        assertNull(postRefused(200))
    }
}
