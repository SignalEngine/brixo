package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class CookAlarmsTest {
    private val t0 = 1_000_000L
    private fun alarms(vararg r: Pair<String, Long>) = CookAlarms().also { it.set(r.toList(), t0) }

    @Test fun twoAlarmsEndingTogetherComeOutOfOneDue() {
        val a = alarms("Rice" to 60_000L, "Curry" to 60_000L)
        assertEquals(listOf("Rice", "Curry"), a.due(t0 + 60_000L))
        assertEquals(emptyList<CookAlarms.Alarm>(), a.list)
    }

    @Test fun dueReturnsEarliestFirstAndKeepsTheRest() {
        val a = alarms("Curry" to 90_000L, "Rice" to 30_000L, "Onion" to 60_000L)
        assertEquals(listOf("Rice", "Onion"), a.due(t0 + 60_000L))
        assertEquals(listOf("Curry"), a.list.map { it.name })
    }

    @Test fun nextInIsTheSoonestAndLastInTheLatest() {
        val a = alarms("Rice" to 30_000L, "Curry" to 90_000L)
        assertEquals(30_000L, a.nextIn(t0)); assertEquals(90_000L, a.lastIn(t0))
        assertEquals(0L, a.nextIn(t0 + 40_000L)) // past the end: due now, never negative
        assertNull(CookAlarms().nextIn(t0)); assertNull(CookAlarms().lastIn(t0))
    }

    @Test fun setReplacesTheList() {
        val a = alarms("Rice" to 30_000L, "Curry" to 90_000L)
        a.set(listOf("Curry" to 90_000L), t0 + 1000L) // Rice was stopped on the face
        assertEquals(listOf("Curry"), a.list.map { it.name }); assertEquals(t0 + 91_000L, a.list[0].endsAt)
        a.set(emptyList(), t0); assertEquals(emptyList<CookAlarms.Alarm>(), a.list)
    }

    @Test fun saveThenLoadKeepsAFutureAlarmAndDropsAPastOne() {
        val a = alarms("Rice" to 30_000L, "Curry" to 90_000L)
        val b = CookAlarms(); b.load(a.save(), t0 + 60_000L) // the service restarted a minute later
        assertEquals(listOf("Curry"), b.list.map { it.name }); assertEquals(t0 + 90_000L, b.list[0].endsAt)
        val c = CookAlarms(); c.load("", t0); assertEquals(emptyList<CookAlarms.Alarm>(), c.list)
    }

    @Test fun zeroOrNegativeMsIsDropped() {
        val a = alarms("Now" to 0L, "Past" to -5L, "Rice" to 1L)
        assertEquals(listOf("Rice"), a.list.map { it.name })
    }

    @Test fun theSeventhAlarmIsDropped() {
        val a = CookAlarms(); a.set((1..7).map { "T$it" to it * 1000L }, t0)
        assertEquals(6, a.list.size); assertEquals("T6", a.list.last().name)
    }

    @Test fun aLongNameIsDropped() {
        val a = alarms("x".repeat(41) to 1000L, "x".repeat(40) to 1000L)
        assertEquals(1, a.list.size)
    }

    @Test fun parseAGoodMessage() {
        val p = CookAlarms.parse("""{"run":[{"name":"Rice","inMs":48000},{"name":"Onion \"2\"","inMs":190000.5}],"ring":1}""")
        assertNotNull(p)
        assertEquals(listOf("Rice" to 48_000L, "Onion \"2\"" to 190_000L), p!!.first); assertEquals(1, p.second)
    }

    @Test fun parseTheEmptyMessage() {
        val p = CookAlarms.parse("""{"run":[],"ring":0}""")
        assertEquals(emptyList<Pair<String, Long>>(), p!!.first); assertEquals(0, p.second)
    }

    @Test fun parseIsNullForJunk() {
        for (j in listOf("", "x", "[]", "{}", """{"run":[],"ring":-1}""", """{"run":[],"ring":1.5}""", """{"run":[{"name":5,"inMs":1}],"ring":0}""", """{"run":[{"name":"a"}],"ring":0}""", """{"run":[{"name":"a","inMs":1}]""", """{"run":"x","ring":0}"""))
            assertNull("should be null: $j", CookAlarms.parse(j))
    }
}
