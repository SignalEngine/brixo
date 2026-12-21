package app.hub.desk

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException

// The 30-min background post (HealthSync.schedule). It always ends in success: a network error, a 5xx or a 401 is filled by the next run.
class HealthWorker(c: Context, p: WorkerParameters) : CoroutineWorker(c, p) {
    override suspend fun doWork(): Result {
        val c = applicationContext
        try {
            if (!HealthSync.installed(c)) return Result.success()
            val client = HealthConnectClient.getOrCreate(c)
            val granted = client.permissionController.getGrantedPermissions()
            val background = client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
            if (workerMayRead(granted, background)) HealthSync.post(c, granted, fromWorker = true)
        } catch (e: CancellationException) {
            throw e
        } catch (e: SecurityException) {
            android.util.Log.w("brixo", "health read refused in the background")
        } catch (e: Exception) {
            android.util.Log.w("brixo", "health worker failed: ${e.javaClass.simpleName}")
        }
        return Result.success()
    }
}
