package app.metafoco.android

object OtaBootGuard {
    fun shouldRollback(pendingBoots: Int): Boolean = pendingBoots >= 2
}
