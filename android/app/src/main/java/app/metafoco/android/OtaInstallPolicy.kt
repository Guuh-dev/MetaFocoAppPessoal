package app.metafoco.android

internal enum class OtaInstallDecision { ALLOW, REPLAY_OR_OLD_SEQUENCE, UNAUTHORIZED_ROLLBACK, DOWNGRADE }

internal object OtaInstallPolicy {
    fun evaluate(
        sequence: Long,
        highestSequence: Long,
        activeBundleId: String,
        previousBundleId: String?,
        bundleId: String,
        rollbackOf: String?,
        activeWebVersion: String?,
        candidateWebVersion: String,
    ): OtaInstallDecision {
        if (sequence <= highestSequence) return OtaInstallDecision.REPLAY_OR_OLD_SEQUENCE
        val authorizedRollback = rollbackOf == activeBundleId && bundleId == previousBundleId
        if (rollbackOf != null && !authorizedRollback) return OtaInstallDecision.UNAUTHORIZED_ROLLBACK
        if (!authorizedRollback && activeWebVersion != null) {
            val comparison = OtaSemver.compare(candidateWebVersion, activeWebVersion)
            if (comparison == null || comparison < 0) return OtaInstallDecision.DOWNGRADE
        }
        return OtaInstallDecision.ALLOW
    }
}
