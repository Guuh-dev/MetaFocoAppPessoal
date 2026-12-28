package app.metafoco.android

import android.util.Base64
import org.json.JSONObject
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/** Verifies an ES256 envelope using a public key pinned in the native APK. */
object OtaManifestVerifier {
    const val KEY_ID = "meta-ota-p256-v1"
    private const val PUBLIC_KEY_DER_B64 = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEvDjHCp2Mpr0k69kNHNrbpSDg/4guChN7O0OazwG0DW2U7F5UMbKDasKOL+f41pF//xbQ9Edc9ij6l7fOF8swwQ=="
    private const val MAX_PAYLOAD_BYTES = 256 * 1024

    fun verify(envelope: JSONObject, nativeVersion: String = "2.0.0"): JSONObject {
        require(envelope.optString("algorithm") == "ES256") { "Algoritmo de assinatura OTA não aceito." }
        require(envelope.optString("keyId") == KEY_ID) { "A chave OTA não pertence à raiz confiável deste APK." }
        val payloadEncoded = envelope.optString("payload")
        val signatureEncoded = envelope.optString("signature")
        require(payloadEncoded.isNotBlank() && signatureEncoded.isNotBlank()) { "Manifesto OTA sem assinatura." }
        val payloadBytes = Base64.decode(payloadEncoded, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        require(payloadBytes.size in 2..MAX_PAYLOAD_BYTES) { "Manifesto OTA excede o limite permitido." }
        val signatureBytes = Base64.decode(signatureEncoded, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        val publicKey = KeyFactory.getInstance("EC").generatePublic(
            X509EncodedKeySpec(Base64.decode(PUBLIC_KEY_DER_B64, Base64.DEFAULT)),
        )
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(publicKey)
        verifier.update(payloadEncoded.toByteArray(Charsets.UTF_8))
        require(verifier.verify(signatureBytes)) { "Assinatura OTA inválida ou manifesto adulterado." }
        val text = payloadBytes.toString(Charsets.UTF_8)
        val payload = JSONObject(text)
        require(payload.optInt("schemaVersion", -1) == 1) { "Versão do manifesto OTA incompatível." }
        require(payload.optString("channel") == "preview" || payload.optString("channel") == "production") { "Canal OTA inválido." }
        require(payload.optString("bundleId").matches(Regex("^[A-Za-z0-9._-]{1,128}$"))) { "BundleId OTA inválido." }
        require(payload.optString("downloadUrl").startsWith("https://")) { "Download OTA exige HTTPS." }
        require(payload.optString("sha256").matches(Regex("^[a-fA-F0-9]{64}$"))) { "Hash OTA inválido." }
        require(payload.optLong("sizeBytes", 0) in 1..(25L * 1024 * 1024)) { "Tamanho do bundle OTA inválido." }
        require(OtaSemver.parse(payload.optString("appVersion")) != null) { "Versão web OTA inválida." }
        require(OtaSemver.satisfiesMinNative(nativeVersion, payload.optString("minNativeVersion"))) { "Este bundle requer uma versão nativa mais recente." }
        val now = System.currentTimeMillis()
        require(payload.optLong("issuedAt", 0) in (now - 7L * 24 * 60 * 60 * 1000)..(now + 5 * 60 * 1000)) { "Manifesto OTA fora da janela de validade." }
        require(payload.optLong("expiresAt", 0) > now) { "Manifesto OTA expirado." }
        require(payload.optLong("sequence", 0) > 0) { "Sequência OTA inválida." }
        return payload
    }

    fun signatureValid(envelope: JSONObject): Boolean = try { verify(envelope); true } catch (_: Exception) { false }
}
