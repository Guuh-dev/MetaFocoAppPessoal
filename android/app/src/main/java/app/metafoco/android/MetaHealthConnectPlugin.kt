package app.metafoco.android

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.activity.result.ActivityResultLauncher
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@CapacitorPlugin(name = "MetaHealthConnect")
class MetaHealthConnectPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var permissionLauncher: ActivityResultLauncher<Set<String>>
    private var pendingPermissionCall: PluginCall? = null

    private val permissionByCategory = linkedMapOf(
        "steps" to HealthPermission.getReadPermission(StepsRecord::class),
        "exercise" to HealthPermission.getReadPermission(ExerciseSessionRecord::class),
        "sleep" to HealthPermission.getReadPermission(SleepSessionRecord::class),
    )

    override fun load() {
        permissionLauncher = bridge.registerForActivityResult(
            PermissionController.createRequestPermissionResultContract(),
        ) { granted ->
            val call = pendingPermissionCall
            pendingPermissionCall = null
            if (call != null) {
                call.resolve(JSObject().put("granted", asJsArray(granted)))
            }
            notifyListeners("permissionsChanged", permissionState(granted))
        }
    }

    @PluginMethod
    fun availability(call: PluginCall) {
        val status = HealthConnectClient.getSdkStatus(context, HEALTH_CONNECT_PROVIDER_PACKAGE)
        val name = when (status) {
            HealthConnectClient.SDK_AVAILABLE -> "available"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "provider_update_required"
            else -> "unavailable"
        }
        call.resolve(JSObject().put("status", name).put("available", status == HealthConnectClient.SDK_AVAILABLE))
    }

    @PluginMethod
    fun permissions(call: PluginCall) {
        withClient(call) { client ->
            val granted = client.permissionController.getGrantedPermissions()
            call.resolve(permissionState(granted))
        }
    }

    @PluginMethod
    fun requestHealthPermissions(call: PluginCall) {
        val status = HealthConnectClient.getSdkStatus(context, HEALTH_CONNECT_PROVIDER_PACKAGE)
        if (status != HealthConnectClient.SDK_AVAILABLE) {
            call.reject(if (status == HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
                "Atualize ou instale o Health Connect para continuar."
            } else {
                "Health Connect não está disponível nesta versão do Android."
            }, "HEALTH_CONNECT_UNAVAILABLE")
            return
        }
        if (pendingPermissionCall != null) {
            call.reject("Já existe uma solicitação de permissões em andamento.", "HEALTH_CONNECT_REQUEST_IN_PROGRESS")
            return
        }
        val requested = call.getArray("categories")?.toList<String>()?.toSet() ?: permissionByCategory.keys
        val unknown = requested - permissionByCategory.keys
        if (requested.isEmpty() || unknown.isNotEmpty()) {
            call.reject("Categorias de permissão inválidas.", "HEALTH_CONNECT_INVALID_CATEGORIES")
            return
        }
        pendingPermissionCall = call
        try {
            permissionLauncher.launch(requested.mapNotNull(permissionByCategory::get).toSet())
        } catch (error: Exception) {
            pendingPermissionCall = null
            call.reject("Não foi possível abrir a tela de permissões do Health Connect.", "HEALTH_CONNECT_PERMISSION_UI_FAILED", error)
        }
    }

    @PluginMethod
    fun readSummary(call: PluginCall) {
        withClient(call) { client ->
            val granted = client.permissionController.getGrantedPermissions()
            val now = Instant.now()
            val start = now.minus(Duration.ofDays(7))
            var stepsTotal: Long? = null
            var exerciseCount: Int? = null
            var exerciseMinutes: Long? = null
            var sleepCount: Int? = null
            var sleepMinutes: Long? = null
            val sourcePackages = linkedSetOf<String>()

            if (permissionByCategory.getValue("steps") in granted) {
                val records = client.readRecords(ReadRecordsRequest(
                    recordType = StepsRecord::class,
                    timeRangeFilter = TimeRangeFilter.between(start, now),
                )).records
                stepsTotal = records.sumOf { it.count }
                records.mapTo(sourcePackages) { it.metadata.dataOrigin.packageName }
            }
            if (permissionByCategory.getValue("exercise") in granted) {
                val records = client.readRecords(ReadRecordsRequest(
                    recordType = ExerciseSessionRecord::class,
                    timeRangeFilter = TimeRangeFilter.between(start, now),
                )).records
                exerciseCount = records.size
                exerciseMinutes = records.sumOf { Duration.between(it.startTime, it.endTime).toMinutes().coerceAtLeast(0) }
                records.mapTo(sourcePackages) { it.metadata.dataOrigin.packageName }
            }
            if (permissionByCategory.getValue("sleep") in granted) {
                val records = client.readRecords(ReadRecordsRequest(
                    recordType = SleepSessionRecord::class,
                    timeRangeFilter = TimeRangeFilter.between(start, now),
                )).records
                sleepCount = records.size
                sleepMinutes = records.sumOf { Duration.between(it.startTime, it.endTime).toMinutes().coerceAtLeast(0) }
                records.mapTo(sourcePackages) { it.metadata.dataOrigin.packageName }
            }

            val sources = JSArray()
            sourcePackages.forEach(sources::put)
            call.resolve(JSObject()
                .put("windowStart", start.toString())
                .put("windowEnd", now.toString())
                .put("syncedAt", now.toString())
                .put("steps", stepsTotal)
                .put("exerciseSessions", exerciseCount)
                .put("exerciseMinutes", exerciseMinutes)
                .put("sleepSessions", sleepCount)
                .put("sleepMinutes", sleepMinutes)
                .put("sourcePackages", sources)
                .put("persistedByMeta", false))
        }
    }

    @PluginMethod
    fun revokePermissions(call: PluginCall) {
        withClient(call) { client ->
            client.permissionController.revokeAllPermissions()
            call.resolve(JSObject().put("revoked", true).put("persistedByMeta", false))
        }
    }

    override fun handleOnDestroy() {
        pendingPermissionCall = null
        scope.cancel()
        super.handleOnDestroy()
    }

    private fun withClient(call: PluginCall, action: suspend (HealthConnectClient) -> Unit) {
        val status = HealthConnectClient.getSdkStatus(context, HEALTH_CONNECT_PROVIDER_PACKAGE)
        if (status != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("Health Connect não está disponível ou precisa de atualização.", "HEALTH_CONNECT_UNAVAILABLE")
            return
        }
        scope.launch(Dispatchers.IO) {
            try {
                action(HealthConnectClient.getOrCreate(context))
            } catch (error: SecurityException) {
                call.reject("Permissão de saúde não concedida.", "HEALTH_CONNECT_PERMISSION_DENIED", error)
            } catch (error: Exception) {
                call.reject("Falha ao consultar o Health Connect.", "HEALTH_CONNECT_READ_FAILED", error)
            }
        }
    }

    private fun permissionState(granted: Set<String>): JSObject {
        val result = JSObject()
        permissionByCategory.forEach { (category, permission) -> result.put(category, permission in granted) }
        return result.put("granted", asJsArray(granted))
    }

    private fun asJsArray(values: Collection<String>): JSArray {
        val result = JSArray()
        values.forEach(result::put)
        return result
    }

    private companion object {
        const val HEALTH_CONNECT_PROVIDER_PACKAGE = "com.google.android.apps.healthdata"
    }
}
