package app.metafoco.android

object OtaSemver {
    fun parse(version: String): IntArray? {
        val match = Regex("^(\\d+)\\.(\\d+)\\.(\\d+)").find(version.trim()) ?: return null
        val major = match.groupValues[1].toIntOrNull() ?: return null
        val minor = match.groupValues[2].toIntOrNull() ?: return null
        val patch = match.groupValues[3].toIntOrNull() ?: return null
        return intArrayOf(major, minor, patch)
    }

    fun compare(a: String, b: String): Int? {
        val av = parse(a) ?: return null
        val bv = parse(b) ?: return null
        for (i in 0..2) {
            if (av[i] != bv[i]) return av[i].compareTo(bv[i])
        }
        return 0
    }

    fun satisfiesMinNative(currentNativeVersion: String, minNativeVersion: String): Boolean {
        val cmp = compare(currentNativeVersion, minNativeVersion) ?: return false
        return cmp >= 0
    }
}
