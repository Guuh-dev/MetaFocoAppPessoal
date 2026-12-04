package app.metafoco.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class MetaNativePluginTest {
    @Test fun sanitizeStripsPathTraversal() {
        assertEquals("passwd", MetaNativePlugin.sanitizeFilename("../../etc/passwd"))
    }

    @Test fun sanitizeReplacesUnsafeChars() {
        assertEquals("meta_backup_2026.json", MetaNativePlugin.sanitizeFilename("meta backup 2026.json"))
        assertFalse(MetaNativePlugin.sanitizeFilename("a b*c?.ics").contains(' '))
    }

    @Test fun sanitizeFallsBackWhenEmpty() {
        assertEquals("meta-export.txt", MetaNativePlugin.sanitizeFilename("..."))
    }
}

class OtaLogicTest {
    @Test fun semverCompares() {
        assertEquals(-1, OtaSemver.compare("1.0.0", "1.0.1"))
        assertEquals(1, OtaSemver.compare("1.2.0", "1.1.9"))
        assertEquals(0, OtaSemver.compare("1.0.0", "1.0.0"))
        assertEquals(null, OtaSemver.compare("abc", "1.0.0"))
    }

    @Test fun bootGuardRollsBackAfterTwoUnconfirmedBoots() {
        assertFalse(OtaBootGuard.shouldRollback(1))
        org.junit.Assert.assertTrue(OtaBootGuard.shouldRollback(2))
    }
}
