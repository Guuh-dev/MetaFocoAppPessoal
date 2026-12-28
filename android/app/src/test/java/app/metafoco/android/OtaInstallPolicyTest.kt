package app.metafoco.android

import org.junit.Assert.assertEquals
import org.junit.Test

class OtaInstallPolicyTest {
    private fun evaluate(
        sequence: Long = 3,
        active: String = "bundle-v2",
        previous: String? = "bundle-v1",
        bundle: String = "bundle-v3",
        rollbackOf: String? = null,
        activeVersion: String? = "2.0.0",
        candidateVersion: String = "3.0.0",
    ) = OtaInstallPolicy.evaluate(sequence, 2, active, previous, bundle, rollbackOf, activeVersion, candidateVersion)

    @Test fun replayAndOldSequenceAreRejected() {
        assertEquals(OtaInstallDecision.REPLAY_OR_OLD_SEQUENCE, evaluate(sequence = 2))
        assertEquals(OtaInstallDecision.REPLAY_OR_OLD_SEQUENCE, evaluate(sequence = 1))
    }

    @Test fun unauthorizedRollbackIsRejected() {
        assertEquals(OtaInstallDecision.UNAUTHORIZED_ROLLBACK, evaluate(bundle = "bundle-v1", rollbackOf = "other-active"))
        assertEquals(OtaInstallDecision.UNAUTHORIZED_ROLLBACK, evaluate(bundle = "attacker-bundle", rollbackOf = "bundle-v2"))
    }

    @Test fun signedRollbackToPreviousBundleCanUseLowerVersionOnlyWithFreshSequence() {
        assertEquals(OtaInstallDecision.ALLOW, evaluate(sequence = 3, bundle = "bundle-v1", rollbackOf = "bundle-v2", candidateVersion = "1.0.0"))
        assertEquals(OtaInstallDecision.REPLAY_OR_OLD_SEQUENCE, evaluate(sequence = 2, bundle = "bundle-v1", rollbackOf = "bundle-v2", candidateVersion = "1.0.0"))
    }

    @Test fun downgradeAndInvalidVersionAreRejected() {
        assertEquals(OtaInstallDecision.DOWNGRADE, evaluate(candidateVersion = "1.9.9"))
        assertEquals(OtaInstallDecision.DOWNGRADE, evaluate(candidateVersion = "invalid"))
    }

    @Test fun newerVersionIsAllowed() {
        assertEquals(OtaInstallDecision.ALLOW, evaluate(candidateVersion = "2.0.1"))
    }
}
