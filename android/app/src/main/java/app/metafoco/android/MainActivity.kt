package app.metafoco.android

import android.content.Context
import android.content.Intent
import android.os.Bundle
import com.getcapacitor.BridgeActivity
import java.io.File

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(MetaNativePlugin::class.java)
        registerPlugin(MetaOtaPlugin::class.java)
        super.onCreate(savedInstanceState)
        restoreOtaBundle()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
    }

    /**
     * Re-applies the last OTA bundle on cold start. A bundle that failed to confirm
     * (notifyAppReady) after repeated boots is discarded in favour of the backup / native assets.
     */
    private fun restoreOtaBundle() {
        try {
            val prefs = getSharedPreferences("meta_ota_prefs", Context.MODE_PRIVATE)
            val dir = File(filesDir, "ota")
            val active = File(dir, "active")
            val nativeVersion = packageManager.getPackageInfo(packageName, 0).versionName ?: ""
            if (prefs.getString("nativeVersion", null) != nativeVersion) {
                // New APK: a stale web bundle must never override newer native assets.
                dir.deleteRecursively()
                prefs.edit().clear().putString("nativeVersion", nativeVersion).apply()
                return
            }
            if (!File(active, "index.html").exists()) return

            val pending = prefs.getInt("pendingBoots", 0) + 1
            if (!prefs.getBoolean("confirmed", true) && OtaBootGuard.shouldRollback(pending)) {
                active.deleteRecursively()
                val backup = File(dir, "backup")
                if (backup.exists()) backup.renameTo(active)
                prefs.edit().putInt("pendingBoots", 0).putBoolean("confirmed", true)
                    .putString("activeBundleId", if (active.exists()) "previous" else "native").apply()
                if (!active.exists()) return
            } else {
                prefs.edit().putInt("pendingBoots", pending).apply()
            }
            bridge.setServerBasePath(active.absolutePath + "/")
        } catch (_: Exception) {
            // Never block startup because of OTA bookkeeping.
        }
    }
}
