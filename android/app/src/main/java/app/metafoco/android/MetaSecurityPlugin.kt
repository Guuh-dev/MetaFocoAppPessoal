package app.metafoco.android

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.os.Build
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.fragment.app.FragmentActivity
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@CapacitorPlugin(name = "MetaSecurity")
class MetaSecurityPlugin : Plugin() {
    private val vaultPrefs get() = context.getSharedPreferences("meta_secure_vault", android.content.Context.MODE_PRIVATE)
    private val lockPrefs get() = context.getSharedPreferences("meta_app_lock", android.content.Context.MODE_PRIVATE)

    @PluginMethod
    fun biometricStatus(call: PluginCall) {
        val result = BiometricManager.from(context).canAuthenticate(allowedAuthenticators())
        call.resolve(JSObject().put("available", result == BiometricManager.BIOMETRIC_SUCCESS)
            .put("status", when (result) {
                BiometricManager.BIOMETRIC_SUCCESS -> "available"
                BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> "unavailable_no_hardware"
                BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE -> "temporarily_unavailable"
                BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> "not_enrolled"
                else -> "unavailable"
            }).put("appLockEnabled", lockPrefs.getBoolean("enabled", false)))
    }

    @PluginMethod
    fun setAppLockEnabled(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: false
        if (enabled && BiometricManager.from(context).canAuthenticate(allowedAuthenticators()) != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("Biometria ou credencial de bloqueio indisponível neste dispositivo.")
            return
        }
        lockPrefs.edit().putBoolean("enabled", enabled).commit()
        call.resolve(JSObject().put("enabled", enabled))
    }

    @PluginMethod
    fun authenticateAppUnlock(call: PluginCall) {
        val host = activity as? FragmentActivity
        if (host == null || BiometricManager.from(context).canAuthenticate(allowedAuthenticators()) != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("Biometria indisponível neste dispositivo.")
            return
        }
        val prompt = BiometricPrompt(host, { command -> command.run() }, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                lockPrefs.edit().putLong("lastUnlockAt", System.currentTimeMillis()).commit()
                call.resolve(JSObject().put("unlocked", true))
            }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                call.reject("Autenticação biométrica cancelada ou indisponível.")
            }
            override fun onAuthenticationFailed() = Unit
        })
        val promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Desbloquear META")
            .setSubtitle("A biometria protege o acesso local e não substitui sua sessão autenticada.")
            .setAllowedAuthenticators(allowedAuthenticators())
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) promptInfo.setNegativeButtonText("Cancelar")
        prompt.authenticate(promptInfo.build())
    }

    @PluginMethod
    fun putSecret(call: PluginCall) {
        val name = validName(call.getString("name")) ?: run { call.reject("Nome de credencial inválido."); return }
        val value = call.getString("value") ?: run { call.reject("Credencial ausente."); return }
        if (value.isEmpty() || value.length > 64 * 1024) { call.reject("Credencial vazia ou acima do limite."); return }
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateVaultKey())
            cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
            val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            val stored = Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP)
            if (!vaultPrefs.edit().putString(name, stored).commit()) throw IllegalStateException("secure storage commit failed")
            call.resolve(JSObject().put("stored", true))
        } catch (_: Exception) { call.reject("Não foi possível armazenar a credencial de forma segura.") }
    }

    @PluginMethod
    fun getSecret(call: PluginCall) {
        val name = validName(call.getString("name")) ?: run { call.reject("Nome de credencial inválido."); return }
        val stored = vaultPrefs.getString(name, null)
        if (stored == null) { call.resolve(JSObject().put("found", false)); return }
        try {
            val parts = stored.split(":", limit = 2)
            require(parts.size == 2)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateVaultKey(), GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)))
            cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
            val value = String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8)
            call.resolve(JSObject().put("found", true).put("value", value))
        } catch (_: Exception) { call.reject("A credencial protegida não pôde ser recuperada.") }
    }

    @PluginMethod
    fun deleteSecret(call: PluginCall) {
        val name = validName(call.getString("name")) ?: run { call.reject("Nome de credencial inválido."); return }
        vaultPrefs.edit().remove(name).commit()
        call.resolve(JSObject().put("deleted", true))
    }

    private fun validName(raw: String?): String? = raw?.takeIf { it.matches(Regex("^[A-Za-z0-9._-]{1,80}$")) }

    private fun allowedAuthenticators(): Int = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
    } else BiometricManager.Authenticators.BIOMETRIC_STRONG

    private fun getOrCreateVaultKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(VAULT_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(VAULT_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).setRandomizedEncryptionRequired(true).build())
        return generator.generateKey()
    }

    companion object { private const val VAULT_ALIAS = "meta.local.credentials.v1" }
}
