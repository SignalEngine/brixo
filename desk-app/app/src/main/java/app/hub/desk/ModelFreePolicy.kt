package app.hub.desk

/** Small profile rules kept pure so the model-free microphone lifecycle can be regression tested. */
object ModelFreePolicy {
    fun wakeModelsAvailable(modelFree: Boolean) = !modelFree

    fun keepReader(modelFree: Boolean, docked: Boolean, muted: Boolean, testing: Boolean, sessionActive: Boolean): Boolean =
        docked && !muted && (testing || sessionActive || !modelFree)

    // A call opens the mic in the model-free build only when nothing owns it: not open already, not muted, not under a mic test.
    fun startMicOnCall(modelFree: Boolean, readerOpen: Boolean, muted: Boolean, testing: Boolean) = modelFree && !readerOpen && !muted && !testing

    // A camera callback still queued from an older start must do nothing.
    fun cameraCallbackLive(destroyed: Boolean, bound: Boolean, started: Int, current: Int) = !destroyed && !bound && started == current
}
