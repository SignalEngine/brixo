import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import org.gradle.api.tasks.Sync

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// "a1b2c3d 21:40": git short SHA + London build time, shown in the notification. An older stamp on the phone means a stale install.
// No Git repository (an exported copy) or no git program: the stamp says "dev" and the build still configures.
val sha = try {
    val p = ProcessBuilder("git", "rev-parse", "--short", "HEAD").directory(rootDir).redirectErrorStream(true).start()
    val out = p.inputStream.bufferedReader().readText().trim()
    if (p.waitFor() == 0 && out.isNotEmpty()) out else "dev"
} catch (e: Exception) { "dev" }
val stamp = "$sha ${ZonedDateTime.now(ZoneId.of("Europe/London")).format(DateTimeFormatter.ofPattern("HH:mm"))}"
val pairingPreview = providers.gradleProperty("brixoPairingPreview").map(String::toBoolean).getOrElse(false)
val modelFree = providers.gradleProperty("brixoModelFree").map(String::toBoolean).getOrElse(false)
if (modelFree && !pairingPreview) throw GradleException("brixoModelFree requires brixoPairingPreview=true")
val previewTestAbi = providers.gradleProperty("brixoPreviewTestAbi").orNull
if (previewTestAbi != null && !pairingPreview) throw GradleException("brixoPreviewTestAbi requires brixoPairingPreview=true")
if (previewTestAbi != null && previewTestAbi != "x86_64") throw GradleException("brixoPreviewTestAbi only supports x86_64")
val defaultHub = if (pairingPreview) "" else providers.gradleProperty("brixoDefaultHub").getOrElse("https://127.0.0.1:8790")
if (!pairingPreview && !providers.gradleProperty("brixoDefaultHub").isPresent) logger.warn("brixoDefaultHub is not set: this app has no Hub address until it is paired.")
val appId = when { modelFree -> "app.hub.desk.export"; pairingPreview -> "app.hub.desk.pairingpreview"; else -> "app.hub.desk" }
val modelFreeAssetsDir = layout.buildDirectory.dir("generated/modelFreeAssets")
val prepareModelFreeAssets = tasks.register<Sync>("prepareModelFreeAssets") {
    from("src/main/assets")
    exclude("**/*.onnx", "**/*.tflite", "**/*.task")
    into(modelFreeAssetsDir)
    doLast {
        val remaining = fileTree(modelFreeAssetsDir).matching { include("**/*.onnx", "**/*.tflite", "**/*.task") }.files
        check(remaining.isEmpty()) { "Model-free assets still contain model files: ${remaining.joinToString()}" }
    }
}

android {
    namespace = "app.hub.desk"
    compileSdk = 36

    defaultConfig {
        applicationId = appId
        minSdk = 31
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
        ndk { abiFilters += (previewTestAbi ?: "arm64-v8a") } // the Fold 5, or x86_64 only for disposable preview-emulator tests
        buildConfigField("String", "STAMP", "\"$stamp\"")
        buildConfigField("boolean", "BRIXO_PAIRING_PREVIEW", pairingPreview.toString())
        buildConfigField("boolean", "BRIXO_MODEL_FREE", modelFree.toString())
        buildConfigField("String", "DEFAULT_HUB", "\"$defaultHub\"")
        resValue("string", "shortcut_target_package", appId)
        manifestPlaceholders["brixoModelFreeEnabled"] = (!modelFree).toString()
        manifestPlaceholders["brixoShortcuts"] = if (modelFree) "@xml/shortcuts_model_free" else "@xml/shortcuts"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = true }
    androidResources { noCompress += listOf("onnx", "task") }
    if (modelFree) {
        sourceSets.getByName("main").assets.setSrcDirs(listOf(modelFreeAssetsDir))
        tasks.named("preBuild").configure { dependsOn(prepareModelFreeAssets) }
    }
    packaging { jniLibs { useLegacyPackaging = true } } // compressed native libs: 55 MB -> 38 MB, under the 50 MB Telegram file limit
}

dependencies {
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.22.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // v2 camera: the face notices him (on the phone only) and takes one photo for "what's this?"
    implementation("androidx.camera:camera-camera2:1.4.2")
    implementation("androidx.camera:camera-lifecycle:1.4.2")
    implementation("androidx.camera:camera-view:1.4.2")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
    implementation("androidx.activity:activity:1.9.3")
    // the hand pass: he waves or salutes at the camera (on the phone only). 0.10.33: the first whose face detector runs BlazeFace full range
    implementation("com.google.mediapipe:tasks-vision:0.10.33")
    // the Health numbers (steps, sleep) from Health Connect, sent to the Hub every 30 min even with the app closed
    implementation("androidx.health.connect:connect-client:1.1.0")
    implementation("androidx.work:work-runtime-ktx:2.12.0")
    testImplementation("junit:junit:4.13.2")
}
