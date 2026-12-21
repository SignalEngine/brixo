package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingSnapshotTest {
    private val a = Pairing("https://a.example:8443", "a".repeat(64))
    private val b = Pairing("https://b.example:8443", "b".repeat(64))
    @Test fun `a load after a save keeps the saved pairing`() = assertEquals(b, loadInto(true, b, a))
    @Test fun `the first load takes the stored pairing`() { assertEquals(a, loadInto(false, null, a)); assertEquals(null, loadInto(false, null, null)) }
    @Test fun `a post goes out only to the pairing it was built for`() {
        assertTrue(sendTo(a, Pairing(a.url, a.token)))
        assertFalse(sendTo(b, a))
        assertFalse(sendTo(null, a))
        assertFalse(sendTo(Pairing(a.url, b.token), a))
    }
}
