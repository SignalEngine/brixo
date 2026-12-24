package app.hub.desk

// The screens Life Hub's settings may open (hub/web/src/settings/table.ts sends the same names). Anything else opens nothing.
fun phoneTool(name: String): Class<*>? = when (name) {
    "alerts" -> AlertsActivity::class.java
    "learn-face" -> EnrolActivity::class.java
    "teach" -> TeachActivity::class.java
    "mic-test" -> MicTestActivity::class.java
    "face-style" -> FaceStyleActivity::class.java
    else -> null
}
