package app.metafoco.android

import org.json.JSONObject
import java.io.File

internal interface OtaFileOperations {
    fun exists(file: File): Boolean
    fun rename(source: File, target: File): Boolean
    fun deleteRecursively(file: File): Boolean
}

internal class RealOtaFileOperations : OtaFileOperations {
    override fun exists(file: File) = file.exists()
    override fun rename(source: File, target: File) = source.renameTo(target)
    override fun deleteRecursively(file: File) = file.deleteRecursively()
}

internal enum class OtaRecoveryResult { NO_TRANSACTION, COMMITTED, RESTORED, INVALID_JOURNAL, DEFERRED }

/** Reconciles the OTA journal and bundle directories after process death. */
internal class OtaTransactionRecovery(
    private val files: OtaFileOperations = RealOtaFileOperations(),
) {
    fun recover(dir: File, activeBundleId: String, highestSequence: Long): OtaRecoveryResult {
        val journal = File(dir, "transaction.json")
        if (!files.exists(journal)) return OtaRecoveryResult.NO_TRANSACTION
        val transaction = try { JSONObject(journal.readText()) } catch (_: Exception) {
            return OtaRecoveryResult.INVALID_JOURNAL
        }
        val active = File(dir, "active")
        val backup = File(dir, "backup")
        val failed = File(dir, "failed")
        val displaced = File(dir, "recovery-displaced")
        val staging = File(dir, "staging-${transaction.optString("targetBundleId")}")
        val committed = activeBundleId == transaction.optString("targetBundleId") &&
            highestSequence >= transaction.optLong("sequence", Long.MAX_VALUE)
        try {
            if (committed) {
                files.deleteRecursively(displaced)
                files.deleteRecursively(staging)
                files.deleteRecursively(journal)
                return OtaRecoveryResult.COMMITTED
            }
            when (transaction.optString("type")) {
                "install" -> {
                    if (files.exists(backup)) {
                        // Preserve any partially activated bundle until the known-good backup is restored.
                        if (files.exists(active) && !files.exists(displaced) && !files.rename(active, displaced)) {
                            return OtaRecoveryResult.DEFERRED
                        }
                        if (!files.exists(active) && !files.rename(backup, active)) return OtaRecoveryResult.DEFERRED
                        files.deleteRecursively(displaced)
                    } else if (!transaction.optBoolean("hadActive", true) && files.exists(active)) {
                        if (!files.deleteRecursively(active)) return OtaRecoveryResult.DEFERRED
                    }
                }
                "rollback" -> {
                    if (files.exists(failed)) {
                        if (files.exists(active) && !files.exists(displaced) && !files.rename(active, displaced)) {
                            return OtaRecoveryResult.DEFERRED
                        }
                        if (!files.exists(active) && !files.rename(failed, active)) return OtaRecoveryResult.DEFERRED
                    }
                    // Complete a prior recovery that restored the former active bundle but could not
                    // place the rollback target into backup before process death.
                    if (files.exists(displaced)) {
                        if (files.exists(backup)) return OtaRecoveryResult.DEFERRED
                        if (!files.rename(displaced, backup)) return OtaRecoveryResult.DEFERRED
                    }
                }
                else -> return OtaRecoveryResult.INVALID_JOURNAL
            }
            files.deleteRecursively(staging)
            if (!files.deleteRecursively(journal)) return OtaRecoveryResult.DEFERRED
            return OtaRecoveryResult.RESTORED
        } catch (_: Exception) {
            return OtaRecoveryResult.DEFERRED
        }
    }
}
