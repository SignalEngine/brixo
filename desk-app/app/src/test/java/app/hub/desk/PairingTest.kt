package app.hub.desk

import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingTest {
    private val token = "ab".repeat(32) // a made-up value
    private fun link(url: String, t: String = token) = "brixo://pair?url=$url&token=$t"
    private val home = Pairing("https://pc.example.invalid", token)

    @Test fun `a good link gives the origin and the token, encoded or not`() {
        assertEquals(home, PairLink.parse(link("https://pc.example.invalid")))
        assertEquals(home, PairLink.parse(" " + link("https%3A%2F%2Fpc.example.invalid%2F") + "\n"))
        assertEquals("https://pc.example.invalid:8443", PairLink.parse(link("https://pc.example.invalid:8443/x"))!!.url)
        assertEquals("https://pc.example.invalid", PairLink.parse(link("https://PC.example.invalid:443"))!!.url) // one origin spelling: the mic grant and link checks compare it raw
    }

    @Test fun `anything but https and 64 hex is refused`() {
        for (bad in listOf(
            link("http://pc.example.invalid"), link("pc.example.invalid"), link("https://"), link("https://good.example@evil.example"),
            link("https://pc.example.invalid", token.dropLast(1)), link("https://pc.example.invalid", token + "a"), link("https://pc.example.invalid", "g".repeat(64)),
            "brixo://pair?token=$token", "brixo://pair?url=https://a.example", "brixo://other?url=https://a.example&token=$token",
            "https://github.com/example/brixo/releases", "brixo://pair", "brixo://pair?url=%zz&token=$token", "",
        )) assertNull(bad, PairLink.parse(bad))
    }

    @Test fun `the scanner names the download code, other input is just not valid`() {
        assertEquals("That's the download code. Scan code 2.", PairLink.scanProblem("https://github.com/example/brixo/releases"))
        assertEquals("That pairing link isn't valid", PairLink.scanProblem("brixo://pair?url=http://a.example&token=$token"))
        assertNull(PairLink.scanProblem(link("https://a.example")))
    }

    @Test fun `only a 200 is paired`() {
        assertEquals(PairResult.PAIRED, PairResult.of(200))
        for (c in listOf(401, 403)) assertEquals(PairResult.REFUSED, PairResult.of(c))
        for (c in listOf(null, 404, 500, 502)) assertEquals(PairResult.UNREACHABLE, PairResult.of(c))
    }

    @Test fun `questions show the full origin with the port`() {
        val a = Pairing("https://h.example.invalid:8443", token); val b = Pairing("https://h.example.invalid:9443", token)
        assertEquals("Pair with https://h.example.invalid:8443? Voice, camera and the face will use this computer.", PairLink.newQuestion(a))
        assertEquals("Pair with https://h.example.invalid:9443? This replaces https://h.example.invalid:8443.", PairLink.replaceQuestion(b, a))
        assertNotEquals(PairLink.newQuestion(a), PairLink.newQuestion(b))
    }

    @Test fun `origin always has a port`() {
        assertEquals("https://h.example.invalid:8443", Pairing("https://h.example.invalid:8443", token).origin)
        assertEquals("https://h.example.invalid:443", Pairing("https://h.example.invalid", token).origin)
    }

    @Test fun `only the same origin and token skips the question`() {
        val a = Pairing("https://h.example.invalid:8443", token)
        assertTrue(needsYes(null, a))
        assertFalse(needsYes(a, Pairing("https://h.example.invalid:8443", token)))
        assertTrue(needsYes(a, Pairing("https://h.example.invalid:9443", token)))
        assertTrue(needsYes(a, Pairing("https://h.example.invalid:8443", "cd".repeat(32))))
    }

    @Test fun `the unset owner name prefills nothing`() {
        assertEquals("", PairLink.prefill("friend"))
        assertEquals("Sam", PairLink.prefill("Sam"))
    }

    @Test fun `the token goes to the paired computer only`() {
        fun auth(url: String, p: Pairing?) = Server.sign(Request.Builder().url(url).build(), p).header("Authorization")
        assertEquals("Bearer $token", auth("https://pc.example.invalid/api/desk/status", home))
        for (url in listOf("https://evil.example/", "http://pc.example.invalid/", "https://pc.example.invalid:8443/")) assertNull(url, auth(url, home))
        assertNull(auth("https://pc.example.invalid/", null))
    }

    @Test fun `the app names itself to the paired computer only`() {
        fun client(url: String) = Server.sign(Request.Builder().url(url).build(), home).header("X-Brixo-Client")
        assertEquals("face", client("https://pc.example.invalid/api/desk/status"))
        assertNull(client("https://evil.example/"))
    }

    @Test fun `the page gets the token once, then the cookie carries it`() {
        assertEquals("https://pc.example.invalid/?desk=1&token=$token", home.page(cookie = false))
        assertEquals("https://pc.example.invalid/?desk=1", home.page(cookie = true))
        assertEquals("https://pc.example.invalid/?hand=1&token=$token", home.page(cookie = false, docked = false))
        assertEquals("https://pc.example.invalid/", home.page(cookie = true, docked = false))
    }

    @Test fun `a claim answered after a re-pairing marks nothing`() {
        val other = home.copy(token = home.token + "x")
        assertTrue(claimHolds(true, home, home))
        assertFalse(claimHolds(true, home, other)); assertFalse(claimHolds(true, home, null)); assertFalse(claimHolds(true, null, null)); assertFalse(claimHolds(false, home, home))
    }
    @Test fun `sameTrust compares origin and token`() {
        val b = Pairing("https://other.example.invalid", token)
        assertTrue(sameTrust(null, null)); assertTrue(sameTrust(home, home))
        assertFalse(sameTrust(home, b)); assertFalse(sameTrust(null, home)); assertFalse(sameTrust(home, null))
    }

    @Test fun `probeResult needs a Hub-shaped body on 200`() {
        assertEquals(PairResult.PAIRED, probeResult(200, "{\"cook\":null}"))
        assertEquals(PairResult.UNREACHABLE, probeResult(200, "<html>"))
        assertEquals(PairResult.UNREACHABLE, probeResult(200, "{}"))
        assertEquals(PairResult.UNREACHABLE, probeResult(200, null))
        assertEquals(PairResult.REFUSED, probeResult(403, null))
        assertEquals(PairResult.UNREACHABLE, probeResult(null, null))
    }

    @Test fun `cookieHas matches the exact token only`() {
        assertTrue(cookieHas("a=1; hub_token=$token", token))
        assertFalse(cookieHas("hub_token=OLD", token))
        assertFalse(cookieHas(null, token))
        assertFalse(cookieHas("xhub_token=$token", token))
    }
}
