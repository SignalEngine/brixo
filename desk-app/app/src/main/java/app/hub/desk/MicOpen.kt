package app.hub.desk

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.MicrophoneDirection
import android.media.MicrophoneInfo
import android.media.audiofx.AcousticEchoCanceler
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

// An open microphone and what it needs to let go of. Shared by the talk path (WakeService) and the mic test.
class OpenMic(val rec: AudioRecord, private val aec: AcousticEchoCanceler?, val aecOn: Boolean, val preferredOk: Boolean?, val wantType: Int? = null, private val onClose: (() -> Unit)? = null) {
    fun close() {
        aec?.release()
        try { rec.stop() } catch (_: IllegalStateException) {}
        rec.release()
        try { onClose?.invoke() } catch (_: Exception) {}
    }
}

fun builtInMics(c: Context): List<AudioDeviceInfo> =
    c.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_INPUTS).filter { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }

// Attached inputs that are not part of the phone, by Android device type.
val EXT_KINDS = linkedMapOf(AudioDeviceInfo.TYPE_USB_DEVICE to "usb", AudioDeviceInfo.TYPE_USB_HEADSET to "usbset", AudioDeviceInfo.TYPE_BLUETOOTH_SCO to "bt", AudioDeviceInfo.TYPE_BLE_HEADSET to "ble")
fun externalMics(c: Context): List<AudioDeviceInfo> = c.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_INPUTS).filter { it.type in EXT_KINDS }
// Named by product name, never by address: Android hides a Bluetooth address from an app without the Bluetooth permission.
fun extMic(d: AudioDeviceInfo) = ExtMic(EXT_KINDS.getValue(d.type), d.productName?.toString() ?: "")
private const val BT_WAIT_MS = 2500

// After a Bluetooth row, or when live talk loses its Bluetooth mic: the call route goes back to the phone's loudspeaker, as WakeService.callMode set it. Call mode already off: just let go.
fun speakerBack(am: AudioManager) {
    val spk = if (am.mode == AudioManager.MODE_IN_COMMUNICATION) am.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER } else null
    if (spk != null) am.setCommunicationDevice(spk) else am.clearCommunicationDevice()
}

// The kind ("usb", "usbset", "bt", "ble") of an audio device, or null when it is not an external one (the phone's own speaker or mic).
fun extKind(d: AudioDeviceInfo?): String? = d?.let { EXT_KINDS[it.type] ?: if (it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) "bt" else null }


// strict = the mic test: a refused route is an error there (never score it under the asked-for name), and it starts a Bluetooth call link itself and waits for it. Live talk (not strict) starts that link in WakeService.btStart, never waiting, and falls back to default routing.
fun openMic(c: Context, setup: MicSetup, bytes: Int, strict: Boolean = false): OpenMic {
    val source = when (setup.source) {
        MicSource.COMM -> MediaRecorder.AudioSource.VOICE_COMMUNICATION // turns the phone's echo cancelling on, so her voice is not heard as his
        MicSource.RECOG -> MediaRecorder.AudioSource.VOICE_RECOGNITION
        MicSource.MIC -> MediaRecorder.AudioSource.MIC
        MicSource.RAW -> MediaRecorder.AudioSource.UNPROCESSED
    }
    val rec = AudioRecord(source, Wake.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bytes)
    var aec: AcousticEchoCanceler? = null
    var wantType: Int? = null
    var onClose: (() -> Unit)? = null
    try {
        if (rec.state != AudioRecord.STATE_INITIALIZED) throw IllegalStateException("microphone did not initialise")
        // tells the phone's mic processing that the talker faces the screen (Android 10+; ignored where unsupported)
        if (setup.source != MicSource.RAW) try { rec.setPreferredMicrophoneDirection(MicrophoneDirection.MIC_DIRECTION_TOWARDS_USER) } catch (_: Exception) {}
        var preferredOk: Boolean? = null
        if (setup.external) {
            val am = c.getSystemService(AudioManager::class.java)
            val dev = externalMics(c).withIndex().firstOrNull { (i, d) -> MicSetups.ext(extMic(d), i).addr == setup.addr }?.value
            if (dev == null) { preferredOk = false; if (strict) throw IllegalStateException("external mic not attached") }
            else {
                wantType = dev.type
                // Bluetooth call audio only flows once that headset is the communication device, and the link takes a second or two. Here: mic test only (live talk: WakeService.btStart).
                if (strict && (dev.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || dev.type == AudioDeviceInfo.TYPE_BLE_HEADSET)) {
                    val out = am.availableCommunicationDevices.firstOrNull { it.type == dev.type } ?: throw IllegalStateException("bluetooth mic is not a call device")
                    onClose = { speakerBack(am) }
                    if (!am.setCommunicationDevice(out)) throw IllegalStateException("bluetooth route refused")
                    var left = BT_WAIT_MS
                    while (am.communicationDevice?.type != dev.type) { if (left <= 0) throw IllegalStateException("bluetooth link did not start"); Thread.sleep(100); left -= 100 }
                }
                preferredOk = rec.setPreferredDevice(dev)
                if (strict && preferredOk != true) throw IllegalStateException("mic route refused")
            }
        } else if (setup.addr != null) {
            val dev = builtInMics(c).withIndex().firstOrNull { (i, d) -> MicSetups.addrKey(d.address, i) == setup.addr }?.value
            preferredOk = dev != null && rec.setPreferredDevice(dev)
            // a refused route records on the default mic: never score it under the asked-for mic's name (review r1)
            if (strict && preferredOk != true) throw IllegalStateException("mic route refused")
        }
        rec.startRecording()
        if (rec.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw IllegalStateException("microphone did not start")
        var aecOn = false
        if (setup.source == MicSource.COMM) {
            // Belt and braces: the platform echo canceller, asked for by name on this record (some phones only run it when asked). Optional.
            aec = try { if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(rec.audioSessionId) else null } catch (_: Exception) { null }
            aecOn = try { aec?.setEnabled(true); aec?.enabled == true } catch (_: Exception) { false }
        }
        return OpenMic(rec, aec, aecOn, preferredOk, wantType, onClose)
    } catch (e: Exception) {
        try { onClose?.invoke() } catch (_: Exception) {}
        aec?.release()
        try { rec.stop() } catch (_: Exception) {}
        rec.release()
        throw e
    }
}

// The wake word's microphone: the default setup with default routing, opened while the phone is in normal mode (no talk open).
// WakeService opens its idle mic through this and Teach Jarvis records through it, so his clips are what the detector hears.
// The frames go to the wake model as they are read: no gain (MIC_GAIN is only for the audio sent to Hub in a talk).
fun micBufferBytes(): Int = maxOf(AudioRecord.getMinBufferSize(Wake.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), Wake.FRAME * 2 * 4)
fun openWakeMic(c: Context): OpenMic = openMic(c, MicSetup.DEFAULT, micBufferBytes())

fun micJson(m: MicrophoneInfo): JSONObject = JSONObject().put("name", m.description).put("addr", m.address).put("where", m.location).put("pos", "${m.position.x},${m.position.y},${m.position.z}")

// What Android really did with the request, read after the first frame.
fun appliedJson(c: Context, m: OpenMic, setup: MicSetup): JSONObject {
    val am = c.getSystemService(AudioManager::class.java)
    val j = JSONObject().put("asked", JSONObject().put("source", setup.source.name).put("addr", setup.addr ?: JSONObject.NULL))
    val cfg = try { m.rec.activeRecordingConfiguration } catch (_: Exception) { null }
    fun <T> tryPut(key: String, f: () -> T) { try { j.put(key, f()) } catch (_: Exception) {} }
    tryPut("source") { cfg?.audioSource ?: -1 }
    tryPut("clientSource") { cfg?.clientAudioSource ?: -1 }
    tryPut("mode") { am.mode }
    tryPut("aecAvailable") { AcousticEchoCanceler.isAvailable() }
    tryPut("aecOn") { m.aecOn }
    tryPut("effects") { JSONArray().also { a -> cfg?.effects?.forEach { a.put(it.type.toString()) } } }
    tryPut("clientEffects") { JSONArray().also { a -> cfg?.clientEffects?.forEach { a.put(it.type.toString()) } } }
    tryPut("routed") { m.rec.routedDevice?.let { JSONObject().put("type", it.type).put("addr", it.address).put("name", it.productName.toString()) } ?: JSONObject.NULL }
    tryPut("mics") { JSONArray().also { a -> m.rec.activeMicrophones.forEach { a.put(micJson(it)) } } }
    tryPut("silenced") { cfg?.isClientSilenced ?: false }
    tryPut("preferredOk") { m.preferredOk ?: JSONObject.NULL }
    tryPut("mediaVol") { "${am.getStreamVolume(AudioManager.STREAM_MUSIC)}/${am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)}" }
    return j
}
