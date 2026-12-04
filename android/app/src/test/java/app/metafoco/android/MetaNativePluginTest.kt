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
