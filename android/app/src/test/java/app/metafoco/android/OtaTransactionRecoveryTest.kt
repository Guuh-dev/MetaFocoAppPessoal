package app.metafoco.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject
import java.io.File
import java.nio.file.Files

class OtaTransactionRecoveryTest {
    private fun fixture(): File = Files.createTempDirectory("meta-ota-recovery-").toFile()
    private fun bundle(dir: File, name: String, marker: String) {
        File(dir, name).mkdirs()
        File(dir, "$name/index.html").writeText(marker)
    }
    private fun journal(dir: File, type: String = "install", target: String = "bundle-v2", sequence: Long = 2, hadActive: Boolean = true) {
        File(dir, "transaction.json").writeText(JSONObject()
            .put("type", type).put("targetBundleId", target).put("sequence", sequence)
            .put("hadActive", hadActive).toString())
    }
    private fun marker(dir: File, name: String = "active") = File(dir, "$name/index.html").takeIf { it.exists() }?.readText()

    @Test fun crashBeforeTransactionKeepsActiveAndIgnoresPartialDownload() {
        val dir = fixture()
        try {
            bundle(dir, "active", "trusted-v1")
            File(dir, ".bundle-v2.download").writeText("partial")
            bundle(dir, "staging-bundle-v2", "partial-staging")
            assertEquals(OtaRecoveryResult.NO_TRANSACTION, OtaTransactionRecovery().recover(dir, "bundle-v1", 1))
            assertEquals("trusted-v1", marker(dir))
            assertTrue(File(dir, "staging-bundle-v2/index.html").exists())
        } finally { dir.deleteRecursively() }
    }

    @Test fun crashAfterJournalBeforeSwapPreservesTrustedBundleAndDropsStaging() {
        val dir = fixture()
        try {
            bundle(dir, "active", "trusted-v1")
            bundle(dir, "staging-bundle-v2", "new-v2")
            journal(dir)
            assertEquals(OtaRecoveryResult.RESTORED, OtaTransactionRecovery().recover(dir, "bundle-v1", 1))
            assertEquals("trusted-v1", marker(dir))
            assertFalse(File(dir, "staging-bundle-v2").exists())
            assertFalse(File(dir, "transaction.json").exists())
        } finally { dir.deleteRecursively() }
    }

    @Test fun crashAfterActiveMovedToBackupRestoresPreviousBundle() {
        val dir = fixture()
        try {
            bundle(dir, "backup", "trusted-v1")
            bundle(dir, "staging-bundle-v2", "new-v2")
            journal(dir)
            assertEquals(OtaRecoveryResult.RESTORED, OtaTransactionRecovery().recover(dir, "bundle-v1", 1))
            assertEquals("trusted-v1", marker(dir))
            assertFalse(File(dir, "backup").exists())
        } finally { dir.deleteRecursively() }
    }

    @Test fun crashAfterSwapBeforePreferenceCommitRestoresPreviousBundle() {
        val dir = fixture()
        try {
            bundle(dir, "active", "new-v2")
            bundle(dir, "backup", "trusted-v1")
            journal(dir)
            assertEquals(OtaRecoveryResult.RESTORED, OtaTransactionRecovery().recover(dir, "bundle-v1", 1))
            assertEquals("trusted-v1", marker(dir))
        } finally { dir.deleteRecursively() }
    }

    @Test fun crashAfterPreferenceCommitKeepsNewBundleAndClearsJournal() {
        val dir = fixture()
        try {
            bundle(dir, "active", "new-v2")
            bundle(dir, "backup", "trusted-v1")
            journal(dir)
            assertEquals(OtaRecoveryResult.COMMITTED, OtaTransactionRecovery().recover(dir, "bundle-v2", 2))
            assertEquals("new-v2", marker(dir))
            assertTrue(File(dir, "backup/index.html").exists())
            assertFalse(File(dir, "transaction.json").exists())
        } finally { dir.deleteRecursively() }
    }

    @Test fun rollbackInterruptionRestoresFormerActiveAndRetainsRollbackTarget() {
        val dir = fixture()
        try {
            bundle(dir, "active", "trusted-v1")
            bundle(dir, "failed", "current-v2")
            journal(dir, type = "rollback", target = "bundle-v1", sequence = 2)
            assertEquals(OtaRecoveryResult.RESTORED, OtaTransactionRecovery().recover(dir, "bundle-v2", 2))
            assertEquals("current-v2", marker(dir))
            assertEquals("trusted-v1", marker(dir, "backup"))
        } finally { dir.deleteRecursively() }
    }

    @Test fun malformedJournalFailsClosedWithoutTouchingActiveBundle() {
        val dir = fixture()
        try {
            bundle(dir, "active", "trusted-v1")
            File(dir, "transaction.json").writeText("{broken")
            assertEquals(OtaRecoveryResult.INVALID_JOURNAL, OtaTransactionRecovery().recover(dir, "bundle-v1", 1))
            assertEquals("trusted-v1", marker(dir))
            assertTrue(File(dir, "transaction.json").exists())
        } finally { dir.deleteRecursively() }
    }

    @Test fun storageRenameFailureDefersRecoveryWithoutDeletingBackupOrJournal() {
        val dir = fixture()
        try {
            bundle(dir, "backup", "trusted-v1")
            journal(dir)
            val failing = object : OtaFileOperations by RealOtaFileOperations() {
                override fun rename(source: File, target: File) = false
            }
            assertEquals(OtaRecoveryResult.DEFERRED, OtaTransactionRecovery(failing).recover(dir, "bundle-v1", 1))
            assertEquals("trusted-v1", marker(dir, "backup"))
            assertTrue(File(dir, "transaction.json").exists())
        } finally { dir.deleteRecursively() }
    }

    @Test fun partialBundleWithoutJournalIsNeverPromoted() {
        val dir = fixture()
        try {
            bundle(dir, "active", "trusted-v1")
            bundle(dir, "staging-bundle-v2", "partial")
            assertEquals(OtaRecoveryResult.NO_TRANSACTION, OtaTransactionRecovery().recover(dir, "bundle-v1", 1))
            assertEquals("trusted-v1", marker(dir))
        } finally { dir.deleteRecursively() }
    }
}
