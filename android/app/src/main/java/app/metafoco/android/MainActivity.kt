package app.metafoco.android

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Build
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import com.getcapacitor.BridgeActivity
import java.io.File

class MainActivity : BridgeActivity() {
    private var appLockPromptShowing = false
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(MetaNativePlugin::class.java)
        registerPlugin(MetaOtaPlugin::class.java)
        registerPlugin(MetaSecurityPlugin::class.java)
        super.onCreate(savedInstanceState)
        if (getSharedPreferences("meta_app_lock", Context.MODE_PRIVATE).getBoolean("enabled", false)) {
            getSharedPreferences("meta_app_lock", Context.MODE_PRIVATE).edit().putBoolean("requireUnlock", true).commit()
        }
        restoreOtaBundle()
    }

    override fun onPause() {
        val prefs = getSharedPreferences("meta_app_lock", Context.MODE_PRIVATE)
        if (!appLockPromptShowing && prefs.getBoolean("enabled", false)) {
            prefs.edit().putBoolean("requireUnlock", true).commit()
        }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        val prefs = getSharedPreferences("meta_app_lock", Context.MODE_PRIVATE)
        if (prefs.getBoolean("enabled", false) && prefs.getBoolean("requireUnlock", false) && !appLockPromptShowing) {
            window.decorView.post { requestAppUnlock() }
        }
    }

    private fun requestAppUnlock() {
        if (appLockPromptShowing || isFinishing) return
        val allowedAuthenticators = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        } else BiometricManager.Authenticators.BIOMETRIC_STRONG
        if (BiometricManager.from(this).canAuthenticate(allowedAuthenticators) != BiometricManager.BIOMETRIC_SUCCESS) {
            finish()
            return
        }
        appLockPromptShowing = true
        val prompt = BiometricPrompt(this, mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                getSharedPreferences("meta_app_lock", Context.MODE_PRIVATE).edit()
                    .putBoolean("requireUnlock", false).putLong("lastUnlockAt", System.currentTimeMillis()).commit()
                appLockPromptShowing = false
            }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                appLockPromptShowing = false
                finish()
            }
        })
        val promptInfo = BiometricPrompt.PromptInfo.Builder().setTitle("Desbloquear META")
            .setSubtitle("A biometria protege o acesso local; sua sessão do servidor continua independente.")
            .setAllowedAuthenticators(allowedAuthenticators)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) promptInfo.setNegativeButtonText("Sair")
        prompt.authenticate(promptInfo.build())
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
            recoverOtaTransaction(dir, prefs, active)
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
                val backup = File(dir, "backup")
                val failed = File(dir, "failed")
                failed.deleteRecursively()
                if (active.exists() && !active.renameTo(failed)) return
                if (backup.exists() && !backup.renameTo(active)) {
                    if (failed.exists()) failed.renameTo(active)
                    return
                }
                val previousBundleId = prefs.getString("previousBundleId", "native") ?: "native"
                val previousWebVersion = prefs.getString("previousWebVersion", null)
                prefs.edit().putInt("pendingBoots", 0).putBoolean("confirmed", true)
                    .putString("activeBundleId", if (active.exists()) previousBundleId else "native")
                    .putString("activeWebVersion", if (active.exists()) previousWebVersion else null)
                    .remove("previousBundleId").remove("previousWebVersion").commit()
                failed.deleteRecursively()
                if (!active.exists()) return
            } else {
                prefs.edit().putInt("pendingBoots", pending).apply()
            }
            bridge.setServerBasePath(active.absolutePath + "/")
        } catch (_: Exception) {
            // Never block startup because of OTA bookkeeping.
        }
    }

    private fun recoverOtaTransaction(dir: File, prefs: android.content.SharedPreferences, active: File) {
        val journal = File(dir, "transaction.json")
        if (!journal.exists()) return
        val transaction = try { org.json.JSONObject(journal.readText()) } catch (_: Exception) { return }
        val backup = File(dir, "backup")
        val failed = File(dir, "failed")
        val staging = File(dir, "staging-${transaction.optString("targetBundleId")}")
        val committed = prefs.getString("activeBundleId", "native") == transaction.optString("targetBundleId") &&
            prefs.getLong("highestSequence", 0) >= transaction.optLong("sequence", Long.MAX_VALUE)
        try {
            if (!committed) {
                when (transaction.optString("type")) {
                    "install" -> {
                        if (backup.exists()) {
                            val displaced = File(dir, "recovery-displaced")
                            displaced.deleteRecursively()
                            if (active.exists() && !active.renameTo(displaced)) return
                            if (!backup.renameTo(active)) {
                                if (displaced.exists()) displaced.renameTo(active)
                                return
                            }
                            displaced.deleteRecursively()
                        } else if (!transaction.optBoolean("hadActive", true) && active.exists()) {
                            active.deleteRecursively()
                        }
                    }
                    "rollback" -> if (failed.exists()) {
                        val displaced = File(dir, "recovery-displaced")
                        displaced.deleteRecursively()
                        if (active.exists() && !active.renameTo(displaced)) return
                        if (!failed.renameTo(active)) {
                            if (displaced.exists()) displaced.renameTo(active)
                            return
                        }
                        if (displaced.exists()) {
                            backup.deleteRecursively()
                            if (!displaced.renameTo(backup)) displaced.deleteRecursively()
                        }
                    }
                    else -> return
                }
            }
            staging.deleteRecursively()
            journal.delete()
        } catch (_: Exception) {
            // Keep the journal for a later startup if recovery cannot finish safely.
        }
    }
}
