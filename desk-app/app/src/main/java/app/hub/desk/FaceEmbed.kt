package app.hub.desk

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facedetector.FaceDetector
import java.nio.FloatBuffer
import kotlin.math.hypot

// One upright picture -> the print of the biggest face in it, all on the phone: MediaPipe's face finder gives the eyes, nose and
// mouth; the face is turned and scaled onto the model's 112 x 112 template (FaceAlign); the face model (FaceModel.CHOSEN, a
// MobileFaceNet in ONNX, weights stored fp16 by tools/face/half.py, computed in fp32) gives the print. Mirrors tools/face/eval.py, where the threshold was measured: keep the two in step.
// Not thread safe: use it from one thread (FaceWatch's worker, or the enrol screen's).
class FaceEmbed(context: Context) : AutoCloseable {
    class Shot(val print: FloatArray, val crop: Bitmap, val faces: Int, val eyePx: Float)

    private val env = OrtEnvironment.getEnvironment()
    private val model: OrtSession = env.createSession(context.assets.open(FaceModel.CHOSEN.asset).use { it.readBytes() })
    private val input = model.inputNames.first()
    private val finder = try { FaceDetector.createFromOptions(context, FaceDetector.FaceDetectorOptions.builder()
        .setBaseOptions(BaseOptions.builder().setModelAssetPath("blaze_face_short_range.tflite").setDelegate(Delegate.CPU).build())
        .setRunningMode(RunningMode.IMAGE).setMinDetectionConfidence(0.5f).build()) } catch (e: Throwable) { model.close(); throw e } // the ONNX parts first: a failed start leaves nothing open (FaceWatch retries)

    // The face whose box centre is nearest (nearX, nearY) (fractions of the picture), or the biggest face when no point is given.
    // null: no face, or the face is too small to tell who it is.
    fun shot(upright: Bitmap, nearX: Float? = null, nearY: Float? = null): Shot? {
        val found = finder.detect(BitmapImageBuilder(upright).build()).detections()
        val w0 = upright.width; val h0 = upright.height
        val face = (if (nearX != null && nearY != null) found.minByOrNull { val b = it.boundingBox(); hypot(b.centerX() / w0 - nearX, b.centerY() / h0 - nearY) }
            else found.maxByOrNull { it.boundingBox().width() * it.boundingBox().height() }) ?: return null
        val kp = face.keypoints().orElse(null)?.takeIf { it.size >= 4 } ?: return null
        val w = upright.width; val h = upright.height
        val pts = FloatArray(8) { i -> val k = kp[i / 2]; if (i % 2 == 0) k.x() * w else k.y() * h }
        if (pts[0] > pts[2]) for (i in 0..1) { val t = pts[i]; pts[i] = pts[i + 2]; pts[i + 2] = t } // image-left eye first
        val eyePx = hypot(pts[2] - pts[0], pts[3] - pts[1])
        if (eyePx < MIN_EYE_PX) return null
        val (a, b, tx, ty) = FaceAlign.similarity(pts.copyOf(2 * POINTS), FaceAlign.TEMPLATE.copyOf(2 * POINTS)).toList()
        val crop = Bitmap.createBitmap(FaceAlign.SIDE, FaceAlign.SIDE, Bitmap.Config.ARGB_8888)
        Canvas(crop).drawBitmap(upright, Matrix().apply { setValues(floatArrayOf(a, -b, tx, b, a, ty, 0f, 0f, 1f)) }, Paint(Paint.FILTER_BITMAP_FLAG))
        return Shot(print(crop), crop, found.size, eyePx)
    }

    private fun print(crop: Bitmap): FloatArray {
        val n = FaceAlign.SIDE * FaceAlign.SIDE
        val px = IntArray(n).also { crop.getPixels(it, 0, FaceAlign.SIDE, 0, 0, FaceAlign.SIDE, FaceAlign.SIDE) }
        val chw = FloatArray(3 * n)
        val off = if (FaceModel.CHOSEN.scaled) 127.5f else 0f; val div = if (FaceModel.CHOSEN.scaled) 127.5f else 1f
        for (i in 0 until n) { val c = px[i]; chw[i] = ((c shr 16 and 255) - off) / div; chw[n + i] = ((c shr 8 and 255) - off) / div; chw[2 * n + i] = ((c and 255) - off) / div }
        OnnxTensor.createTensor(env, FloatBuffer.wrap(chw), longArrayOf(1, 3, FaceAlign.SIDE.toLong(), FaceAlign.SIDE.toLong())).use { t ->
            model.run(mapOf(input to t)).use { out -> @Suppress("UNCHECKED_CAST") return FaceMatch.unit((out[0].value as Array<FloatArray>)[0]) }
        }
    }

    override fun close() { finder.close(); model.close() }

    companion object {
        const val POINTS = 4        // eyes, nose, mouth (eval.py --pts four)
        const val MIN_EYE_PX = 24f  // the template's eyes are 35 px apart: a much smaller face is blown up and blurry
    }
}
