package app.hub.desk

import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

// The body of POST /api/health (plan R3). null = nothing recorded; the brain keeps what it had.
data class Night(val start: Instant, val end: Instant, val minutes: Long)

fun healthBody(connected: Boolean, day: LocalDate, steps: Long?, sleep: Night?): String =
    """{"connected":$connected,"day":"$day","steps":${steps ?: "null"},"sleep":${sleep?.let { """{"start":"${it.start}","end":"${it.end}","minutes":${it.minutes}}""" } ?: "null"}}"""

// "Last night" (plan R3): the sleep sessions (start to end) that end on `day`, from 00:00 to 14:00. Time two sessions share counts once; 26 h at most (the brain's limit).
fun lastNight(sessions: List<Pair<Instant, Instant>>, day: LocalDate, zone: ZoneId): Night? {
    val from = day.atStartOfDay(zone).toInstant()
    val to = day.atTime(14, 0).atZone(zone).toInstant()
    val ends = sessions.filter { (_, end) -> end >= from && end <= to }
    if (ends.isEmpty()) return null
    // start..end is at most 26 h: the brain deletes every stored night inside it. Sessions starting before the cut drop; when none start after it, they are clipped to start at the cut.
    val cut = ends.maxOf { it.second }.minus(Duration.ofHours(26))
    val night = ends.filter { (start, _) -> start >= cut }.ifEmpty { ends.map { (_, end) -> cut to end } }
    var counted = Instant.MIN
    var asleep = Duration.ZERO
    for ((start, end) in night.sortedBy { it.first }) {
        if (end <= counted) continue
        asleep += Duration.between(maxOf(start, counted), end)
        counted = end
    }
    return Night(night.minOf { it.first }, night.maxOf { it.second }, asleep.toMinutes().coerceAtMost(26 * 60))
}

// What to log when the brain does not take the post; null = taken.
fun postRefused(code: Int): String? = if (code in 200..299) null else "health post refused: $code"
