package app.hub.desk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MicSetupTest {
    private val bt = listOf(ExtMic("bt", "WH-1000XM4"), ExtMic("ble", "Buds"))

    @Test fun `quick rows, built-in only is one row`() {
        assertEquals(listOf(MicSetup.DEFAULT), MicSetups.list(emptyList()))
    }

    @Test fun `quick rows, one USB mic makes two, as call-mode setups`() {
        val l = MicSetups.list(listOf(ExtMic("usb", "Jabra SPEAK 510 USB")))
        assertEquals(listOf("comm", "ext-usb-jabraspeak510usb"), l.map { it.id })
        assertEquals("USB mic: Jabra SPEAK 510 USB", l[1].label); assertEquals("usb-jabraspeak510usb", l[1].addr)
        assertTrue(l[1].external && l[1].source == MicSource.COMM)
        assertEquals(listOf("comm", "ext-usbset-buds"), MicSetups.list(listOf(ExtMic("usbset", "Buds"))).map { it.id })
    }

    @Test fun `quick rows, a Bluetooth mic adds no row`() {
        assertEquals(listOf(MicSetup.DEFAULT), MicSetups.list(bt))
        assertEquals(listOf("comm", "ext-usb-jabra"), MicSetups.list(bt + ExtMic("usb", "Jabra")).map { it.id })
    }

    // A setup saved by the old long test is not a row any more, and still has to open until a new check succeeds.
    @Test fun `a setup saved by the old test still resolves`() {
        assertEquals(listOf(MicSource.RAW to null, MicSource.RECOG to null, MicSource.MIC to null, MicSource.COMM to "back"),
            listOf("RAW|", "RECOG|", "MIC|", "COMM|back").map { MicSetups.decode(it)!!.let { s -> s.source to s.addr } })
    }

    @Test fun `mics with no usable address get a number`() {
        assertEquals(listOf("mic1", "mic2"), listOf("", "").mapIndexed { i, a -> MicSetups.addrKey(a, i) })
        assertEquals("micback", MicSetups.addrKey("mic-Back", 0))
    }

    @Test fun `encode and decode round trip for every setup but the default`() {
        for (s in listOf(MicSetups.of(MicSource.COMM, "back"), MicSetups.of(MicSource.RECOG, null), MicSetups.of(MicSource.MIC, null), MicSetups.of(MicSource.RAW, null))) assertEquals(s, MicSetups.decode(MicSetups.encode(s)))
        assertNull(MicSetups.decode(MicSetups.encode(MicSetup.DEFAULT)))
        assertNull(MicSetups.decode(null))
        assertNull(MicSetups.decode("x"))
        assertNull(MicSetups.decode("NOPE|"))
    }

    @Test fun `the cue screen follows the clock, with one STOP`() {
        assertEquals(listOf(4000), MicPlan.CUES_MS)
        val want = mapOf(0 to MicPlan.Cue.QUIET, 1000 to MicPlan.Cue.THREE, 2000 to MicPlan.Cue.TWO, 3000 to MicPlan.Cue.ONE, 4000 to MicPlan.Cue.STOP, 5499 to MicPlan.Cue.STOP, 5500 to MicPlan.Cue.WAIT)
        for ((ms, cue) in want) assertEquals("at $ms", cue, MicPlan.at(ms))
    }

    @Test fun `cue windows do not overlap and fit the clip`() {
        val c = MicPlan.CUES_MS
        assertTrue(c.first() >= 3000)
        for (i in 0 until c.size - 1) assertTrue(c[i] + MicPlan.CUE_SHOW_MS <= c[i + 1])
        assertTrue(c.last() + MicPlan.CUE_SHOW_MS <= MicPlan.PART2_MS)
    }

    @Test fun `wav header and data`() {
        val w = Wav.encode(shortArrayOf(1, -2), 16000)
        assertEquals(48, w.size)
        assertEquals("RIFF", String(w, 0, 4)); assertEquals("WAVE", String(w, 8, 4)); assertEquals("fmt ", String(w, 12, 4)); assertEquals("data", String(w, 36, 4))
        val b = java.nio.ByteBuffer.wrap(w).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        assertEquals(40, b.getInt(4)); assertEquals(16, b.getInt(16)); assertEquals(1, b.getShort(20).toInt()); assertEquals(1, b.getShort(22).toInt())
        assertEquals(16000, b.getInt(24)); assertEquals(32000, b.getInt(28)); assertEquals(2, b.getShort(32).toInt()); assertEquals(16, b.getShort(34).toInt()); assertEquals(4, b.getInt(40))
        assertEquals(listOf<Byte>(1, 0, -2, -1), w.slice(44..47))
    }

    @Test fun `ten setups at most, the phone's own first`() {
        val l = MicSetups.list(List(12) { ExtMic("usb", "Mic $it") })
        assertEquals(10, l.size); assertEquals("comm", l[0].id)
    }

    @Test fun `no name gets a number, a long name is cut`() {
        val a = MicSetups.ext(ExtMic("ble", ""), 1)
        assertEquals("ext-ble-mic2", a.id); assertEquals("Bluetooth LE headset", a.label)
        val b = MicSetups.ext(ExtMic("usbset", "X".repeat(80)), 0)
        assertTrue(b.id.matches(Regex("[a-z0-9-]{1,40}"))); assertTrue(b.label.length <= 60); assertTrue(b.addr!!.length <= 40)
    }

    @Test fun `the same external mic twice is listed once`() {
        assertEquals(1, MicSetups.list(listOf(ExtMic("usb", "Jabra"), ExtMic("usb", "Jabra"))).count { it.external })
    }

    @Test fun `a USB input is a saved setup that round trips, Bluetooth never is`() {
        for (k in listOf("usb", "usbset")) {
            val s = MicSetups.ext(ExtMic(k, "Jabra"), 0)
            assertTrue(s.pickable)
            val back = MicSetups.decode(MicSetups.encode(s))!!
            assertEquals(s.id, back.id); assertEquals(s.addr, back.addr); assertEquals(MicSource.COMM, back.source)
        }
        for (k in listOf("bt", "ble")) { val s = MicSetups.ext(ExtMic(k, "Jabra"), 0); assertTrue(!s.pickable); assertNull(MicSetups.decode(MicSetups.encode(s))) }
        assertNull(MicSetups.decode("COMM|usb-"))
        assertNull(MicSetups.decode("COMM|a-b"))
        assertNull(MicSetups.decode("RECOG|usb-jabra"))
    }

    @Test fun `his voice goes to a paired BT speaker when one is connected, else the phone loudspeaker`() {
        assertEquals(1, MicSetups.voiceOutIndex(listOf(2, 8))) // loudspeaker + BT A2DP: BT
        assertEquals(2, MicSetups.voiceOutIndex(listOf(2, 22, 27))) // BLE speaker
        assertEquals(0, MicSetups.voiceOutIndex(listOf(2, 22))) // USB headset only: loudspeaker
        assertEquals(-1, MicSetups.voiceOutIndex(listOf(22)))
    }

    @Test fun `her voice always leaves a USB device for the loudspeaker`() {
        assertTrue(MicSetups.forceSpeaker("usb")); assertTrue(MicSetups.forceSpeaker("usbset"))
        assertTrue(!MicSetups.forceSpeaker(null)); assertTrue(!MicSetups.forceSpeaker("bt"))
    }

    @Test fun `live talk uses the first Bluetooth call mic among the external mics, never a USB one`() {
        assertEquals(0, MicSetups.liveBtIndex(listOf(7)))        // the speaker's call mic (SCO)
        assertEquals(1, MicSetups.liveBtIndex(listOf(11, 7)))    // a USB mic first: still the Bluetooth one
        assertEquals(0, MicSetups.liveBtIndex(listOf(26, 7)))    // an LE headset counts too
        assertEquals(-1, MicSetups.liveBtIndex(listOf(11, 22)))  // USB only
        assertEquals(-1, MicSetups.liveBtIndex(emptyList()))
    }

    @Test fun `live talk prefers USB inputs over Bluetooth call mics`() {
        assertEquals(1, MicSetups.liveUsbIndex(listOf(7, 11)))
        assertEquals(0, MicSetups.liveUsbIndex(listOf(22, 7)))
        assertEquals(-1, MicSetups.liveUsbIndex(listOf(7, 26, 15)))
        assertEquals(-1, MicSetups.liveUsbIndex(emptyList()))
    }

    @Test fun `with the Bluetooth mic in use his voice plays from the phone loudspeaker, else as before`() {
        assertEquals(0, MicSetups.liveVoiceOutIndex(listOf(2, 8), true))   // speaker connected, its mic in use: the phone talks
        assertEquals(1, MicSetups.liveVoiceOutIndex(listOf(8, 2), true))
        assertEquals(1, MicSetups.liveVoiceOutIndex(listOf(2, 8), false))  // its mic not in use: the Bluetooth speaker, as before
        assertEquals(0, MicSetups.liveVoiceOutIndex(listOf(2), false))
        assertEquals(0, MicSetups.phoneSpeakerIndex(listOf(2, 8))); assertEquals(1, MicSetups.phoneSpeakerIndex(listOf(8, 2)))
        assertEquals(-1, MicSetups.liveVoiceOutIndex(listOf(8), true))     // no phone loudspeaker listed: nothing is forced
    }

    @Test fun `minutes`() {
        assertEquals(1, MicPlan.minutes(1)); assertEquals(1, MicPlan.minutes(3)); assertEquals(2, MicPlan.minutes(4)); assertEquals(4, MicPlan.minutes(10))
    }
}
