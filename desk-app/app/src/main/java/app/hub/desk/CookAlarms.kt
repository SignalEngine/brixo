package app.hub.desk

/**
 * The cook timers the face hands the phone (cooking v2): several at once, each with a name and an end time. Pure Kotlin, no Android imports, so JUnit runs it on the JVM.
 * The face is the master list: every message replaces this one, so a timer stopped by voice is gone from here too.
 */
class CookAlarms {
    data class Alarm(val name: String, val endsAt: Long)

    var list: List<Alarm> = emptyList(); private set

    /** run: name to ms from now. Drops inMs <= 0, names over 40 chars, and anything past the sixth. */
    fun set(run: List<Pair<String, Long>>, now: Long) {
        list = run.filter { it.second > 0 && it.first.length <= MAX_NAME }.take(MAX).map { Alarm(clean(it.first), now + it.second) }
    }

    /** ms to the soonest end (0 or more), null when there is none. */
    fun nextIn(now: Long): Long? = list.minOfOrNull { it.endsAt }?.let { (it - now).coerceAtLeast(0L) }

    /** ms to the latest end. */
    fun lastIn(now: Long): Long? = list.maxOfOrNull { it.endsAt }?.let { (it - now).coerceAtLeast(0L) }

    /** Removes and returns the names that have ended, earliest first. */
    fun due(now: Long): List<String> {
        val ended = list.filter { it.endsAt <= now }.sortedBy { it.endsAt }
        list = list.filter { it.endsAt > now }
        return ended.map { it.name }
    }

    /** One "name TAB endsAt" line per alarm, for the service's saved prefs. */
    fun save(): String = list.joinToString("\n") { it.name + "\t" + it.endsAt }

    /** Reads what save wrote and keeps only the alarms still in the future (a restart brings back the ones still running). */
    fun load(s: String, now: Long) {
        list = s.lineSequence().mapNotNull { line ->
            val i = line.lastIndexOf('\t')
            val at = if (i > 0) line.substring(i + 1).toLongOrNull() else null
            if (at != null && at > now) Alarm(line.substring(0, i), at) else null
        }.take(MAX).toList()
    }

    companion object {
        const val MAX = 6
        const val MAX_NAME = 40
        private fun clean(s: String) = s.replace(Regex("[\t\r\n]"), " ")

        /** {"run":[{"name":"Rice","inMs":48000}],"ring":1}: the timers and how many ring. Null on anything malformed. */
        fun parse(json: String): Pair<List<Pair<String, Long>>, Int>? {
            val root = try { Reader(json).value() } catch (e: Exception) { return null }
            if (root !is Map<*, *>) return null
            val run = root["run"] as? List<*> ?: return null
            val ring = (root["ring"] as? Double)?.takeIf { it >= 0 && it == Math.floor(it) && it < 1000 }?.toInt() ?: return null
            val out = ArrayList<Pair<String, Long>>()
            for (e in run) {
                if (e !is Map<*, *>) return null
                val name = e["name"] as? String ?: return null
                val ms = (e["inMs"] as? Double)?.takeIf { it.isFinite() && Math.abs(it) < 1e12 } ?: return null
                out.add(name to ms.toLong())
            }
            return out to ring
        }

        // A small JSON reader for this one message shape (Map, List, String, Double, Boolean, null); org.json is only a stub on the JVM test classpath.
        private class Reader(val s: String) {
            var i = 0
            fun ws() { while (i < s.length && s[i].isWhitespace()) i++ }
            fun value(): Any? {
                ws()
                val v: Any? = when (val c = s.getOrNull(i) ?: throw IllegalArgumentException("end")) {
                    '{' -> { i++; val m = LinkedHashMap<String, Any?>(); ws(); if (s[i] == '}') i++ else while (true) { ws(); val k = str(); ws(); expect(':'); m[k] = value(); ws(); if (s[i] == ',') i++ else { expect('}'); break } }; m }
                    '[' -> { i++; val l = ArrayList<Any?>(); ws(); if (s[i] == ']') i++ else while (true) { l.add(value()); ws(); if (s[i] == ',') i++ else { expect(']'); break } }; l }
                    '"' -> str()
                    't' -> lit("true", true); 'f' -> lit("false", false); 'n' -> lit("null", null)
                    else -> { if (c != '-' && !c.isDigit()) throw IllegalArgumentException("bad"); val st = i; i++; while (i < s.length && (s[i].isDigit() || s[i] in ".eE+-")) i++; s.substring(st, i).toDouble() }
                }
                return v
            }
            fun expect(c: Char) { if (s.getOrNull(i) != c) throw IllegalArgumentException("expected $c"); i++ }
            fun lit(w: String, v: Any?): Any? { if (!s.startsWith(w, i)) throw IllegalArgumentException("bad"); i += w.length; return v }
            fun str(): String {
                expect('"'); val b = StringBuilder()
                while (true) {
                    val c = s.getOrNull(i++) ?: throw IllegalArgumentException("unterminated")
                    when (c) {
                        '"' -> return b.toString()
                        '\\' -> when (val e = s.getOrNull(i++) ?: throw IllegalArgumentException("unterminated")) {
                            'n' -> b.append('\n'); 't' -> b.append('\t'); 'r' -> b.append('\r'); 'b' -> b.append('\b')
                            'u' -> { b.append(s.substring(i, i + 4).toInt(16).toChar()); i += 4 }
                            else -> b.append(e)
                        }
                        else -> b.append(c)
                    }
                }
            }
        }
    }
}
