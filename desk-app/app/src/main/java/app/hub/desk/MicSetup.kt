package app.hub.desk

// One way of opening the microphone, and the test plan around it. No Android imports: it is unit tested on the JVM.
enum class MicSource { COMM, RECOG, MIC, RAW }

data class MicSetup(val id: String, val label: String, val source: MicSource, val addr: String?) {
    val external: Boolean get() = id.startsWith("ext-") // an attached USB or Bluetooth mic, found by the mic test
    // USB inputs can be saved and used in live talk. A Bluetooth call mic is never saved: live talk uses it by itself while it is connected (WakeService.btStart).
    val pickable: Boolean get() = !external || id.startsWith("ext-usb")
    companion object { val DEFAULT = MicSetup("comm", "Call mode, default mic", MicSource.COMM, null) }
}

// An attached external input, as the mic test names it. kind: "usb" (USB mic or speakerphone), "usbset" (USB headset), "bt" (Bluetooth call audio), "ble" (Bluetooth LE headset).
data class ExtMic(val kind: String, val name: String)

// What a finished run found. NOT_MEASURED: every row failed to open, record or be scored, so it says nothing about any mic.
enum class MicOutcome { NOT_MEASURED, NONE_HEARD, HEARD }

object MicSetups {
    const val MAX = 10 // Hub takes 10 setups a run at most
    private val EXT_LABEL = mapOf("usb" to "USB mic", "usbset" to "USB headset", "bt" to "Bluetooth headset", "ble" to "Bluetooth LE headset")

    // Call mode + that device. id "ext-<kind>-<name>", addr "<kind>-<name>" (the '-' can never be in a built-in mic's key).
    fun ext(m: ExtMic, index: Int): MicSetup {
        val key = "${m.kind}-${addrKey(m.name, index).take(24)}"
        val label = EXT_LABEL[m.kind] ?: "External mic"
        return MicSetup("ext-$key", if (m.name.isBlank()) label else "$label: ${m.name.trim().take(36)}", MicSource.COMM, key)
    }

    // Live talk with a USB input that is saved: the loudspeaker must stay the output when the USB receiver offers to take her voice too.
    // setup: the saved setup (null = default); outKind: the kind of the device her voice is routed to ("usb", "usbset", "bt", "ble", null = not external).
    // Jarvis is a desk speaker: his voice never stays on a USB device (a headset or mic receiver takes it as soon as it is plugged in).
    fun forceSpeaker(outKind: String?): Boolean = outKind == "usb" || outKind == "usbset"

    fun phoneSpeakerIndex(types: List<Int>): Int = types.indexOf(BUILTIN_SPEAKER)

    // Where his voice should play: a paired Bluetooth speaker if one is connected (it can sit away from the mics, so he can hear you over it), else the phone loudspeaker.
    // types: AudioDeviceInfo.type of each output; returns the index to use, or -1.
    fun voiceOutIndex(types: List<Int>): Int = types.indexOfFirst { it == BT_A2DP || it == BLE_SPEAKER }.takeIf { it >= 0 } ?: types.indexOf(BUILTIN_SPEAKER)
    // Live talk: a connected Bluetooth call mic (a speaker's own mic, or an LE headset) becomes the mic while a talk is open. It sits by him, away from the phone's loudspeaker.
    // types: AudioDeviceInfo.type of each attached external input, in externalMics() order; returns the index to use, or -1.
    fun liveBtIndex(types: List<Int>): Int = types.indexOfFirst { it == BT_SCO || it == BLE_HEADSET }
    // Robin 2 Dec: use the Logitech USB mic so it can sit by him while voice plays through the speaker.
    fun liveUsbIndex(types: List<Int>): Int = types.indexOfFirst { it == USB_DEVICE || it == USB_HEADSET }
    // Where his voice plays in live talk. btMic: the Bluetooth mic's call link is asked for or in use. Then the phone loudspeaker: a Bluetooth speaker
    // plays no music while its call mic is open (measured 21:33 on 16 Nov). Otherwise as before.
    fun liveVoiceOutIndex(types: List<Int>, btMic: Boolean): Int = if (btMic) phoneSpeakerIndex(types) else voiceOutIndex(types)
    private const val BUILTIN_SPEAKER = 2 // AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
    private const val BT_A2DP = 8 // TYPE_BLUETOOTH_A2DP
    private const val BLE_SPEAKER = 27 // TYPE_BLE_SPEAKER
    private const val BT_SCO = 7 // TYPE_BLUETOOTH_SCO
    private const val BLE_HEADSET = 26 // TYPE_BLE_HEADSET
    const val USB_DEVICE = 11 // AudioDeviceInfo.TYPE_USB_DEVICE
    const val USB_HEADSET = 22 // AudioDeviceInfo.TYPE_USB_HEADSET

    private val USB_ADDR = Regex("(usb|usbset)-[a-z0-9]{1,24}")
    const val PREFS = "desk"
    const val KEY = "micSetup"

    // A mic's address ("bottom", "mic-back") as a short id part: letters and digits only; empty gives mic1, mic2...
    fun addrKey(raw: String, index: Int): String = raw.lowercase().filter { it in 'a'..'z' || it in '0'..'9' }.ifEmpty { "mic${index + 1}" }

    fun of(source: MicSource, addr: String?): MicSetup = when (source) {
        MicSource.COMM -> if (addr == null) MicSetup.DEFAULT else MicSetup("comm-$addr", "Call mode, $addr mic", source, addr)
        MicSource.RECOG -> MicSetup("recog", "Voice recognition", source, null)
        MicSource.MIC -> MicSetup("mic", "Plain mic", source, null)
        MicSource.RAW -> MicSetup("raw", "Raw (unprocessed)", source, null)
    }

    // The quick test's rows: the phone's call mic, then each plugged-in USB mic. A Bluetooth mic is never a row.
    fun list(ext: List<ExtMic>): List<MicSetup> =
        (listOf(MicSetup.DEFAULT) + ext.mapIndexed { i, m -> ext(m, i) }.filter { it.pickable }.distinctBy { it.id }).take(MAX)

    // stops: one entry a row, null for a row that was not measured.
    fun outcome(stops: List<Int?>): MicOutcome = when {
        stops.all { it == null } -> MicOutcome.NOT_MEASURED
        stops.any { (it ?: 0) > 0 } -> MicOutcome.HEARD
        else -> MicOutcome.NONE_HEARD
    }


    fun encode(s: MicSetup): String = "${s.source.name}|${s.addr ?: ""}"

    // null, bad text or the default all mean "the default".
    fun decode(s: String?): MicSetup? {
        val parts = s?.split("|", limit = 2) ?: return null
        if (parts.size != 2) return null
        val src = MicSource.values().firstOrNull { it.name == parts[0] } ?: return null
        val addr = parts[1].ifEmpty { null }
        if (addr != null && src == MicSource.COMM && addr.matches(USB_ADDR)) { // a saved USB input (kind-name); Bluetooth is never a saved setup
            val kind = addr.substringBefore('-')
            return MicSetup("ext-$addr", EXT_LABEL.getValue(kind), MicSource.COMM, addr)
        }
        if (addr != null && addr.any { it !in 'a'..'z' && it !in '0'..'9' }) return null
        if (src != MicSource.COMM && addr != null) return null
        val setup = of(src, addr)
        return if (setup.id == MicSetup.DEFAULT.id) null else setup
    }
}

// The Bluetooth speaker's own mic in live talk: the wait for its call link, when the mic may move to it, and the one line on the face. Pure: unit tested on the JVM.
object BtLink {
    const val WAIT_MS = 2500L   // the call link takes 1 to 2.5 s to start; after that the talk stays on the phone mic
    const val POLL_MS = 100L
    const val CHECK_FRAMES = 25 // every 2 s the mic thread checks that the Bluetooth mic is still the one recording
    enum class Step { WAIT, UP, GIVE_UP }

    // commType: AudioDeviceInfo.type of the call device Android reports now (null = none); wantType: the Bluetooth mic's type.
    fun step(commType: Int?, wantType: Int, waitedMs: Long): Step = when {
        commType == wantType -> Step.UP
        waitedMs >= WAIT_MS -> Step.GIVE_UP
        else -> Step.WAIT
    }

    // The mic is reopened on the speaker only when he is not mid-sentence: the reopen drops about 0.2 s of sound.
    fun swapNow(state: String): Boolean = state == "thinking" || state == "speaking"

    // mic: "speaker mic", "phone mic", or null (no Bluetooth mic in this talk: nothing is shown, as before). Never over the quiet badge.
    fun hint(mic: String?, app: String, quiet: Boolean): String? = if (quiet || (app != "listening" && app != "thinking" && app != "speaking")) null else mic
}

object MicPlan {
    fun minutes(setups: Int): Int = (setups * 20 + 59) / 60 // about 20 s a setup (5 s reading, 6 s for STOP, the count-ins), rounded up
    const val PASSAGE = "The kettle is on and the rain has cleared."
    // Only as long as the line takes: 400 ms a word, 1.5 s to start and to stop. Extra silence would pull the speech-to-noise figure down.
    val PART1_MS = PASSAGE.split(" ").size * 400 + 1500
    const val PART2_MS = 6_000
    val CUES_MS = listOf(4000) // Hub wants at least 3 s of Brixo's voice before the cue and 1.5 s after it
    const val CUE_SHOW_MS = 1500
    const val GAP_MS = 1500

    enum class Cue { QUIET, THREE, TWO, ONE, STOP, WAIT }

    // What the screen says at `ms` into part 2: a 3-2-1 before the cue, STOP while it shows, then WAIT.
    fun at(ms: Int): Cue {
        for (c in CUES_MS) if (ms >= c && ms < c + CUE_SHOW_MS) return Cue.STOP
        val next = CUES_MS.firstOrNull { it > ms } ?: return Cue.WAIT
        val left = next - ms
        return when { left <= 1000 -> Cue.ONE; left <= 2000 -> Cue.TWO; left <= 3000 -> Cue.THREE; else -> Cue.QUIET }
    }
}

object Wav {
    // 44-byte header, 16-bit mono, little-endian.
    fun encode(pcm: ShortArray, rate: Int): ByteArray {
        val n = pcm.size * 2
        val b = java.nio.ByteBuffer.allocate(44 + n).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        b.put("RIFF".toByteArray()).putInt(36 + n).put("WAVE".toByteArray()).put("fmt ".toByteArray())
        b.putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
        b.put("data".toByteArray()).putInt(n)
        for (s in pcm) b.putShort(s)
        return b.array()
    }
}
