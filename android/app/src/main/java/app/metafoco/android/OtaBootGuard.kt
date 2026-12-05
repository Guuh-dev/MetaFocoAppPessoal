package app.metafoco.android

import android.content.Context
import android.content.SharedPreferences

object OtaBootGuard {
    private const val PREFS_NAME = "meta_ota_prefs"
    private const val KEY_PENDING_BOOTS = "pendingBoots"
    private const val KEY_BOOT_ROLLBACK_COUNT = "bootRollbackCount"
    private const val KEY_CONFIRMED = "confirmed"

    fun shouldRollback(pendingBoots: Int): Boolean = pendingBoots >= 2

    fun recordBootAttempt(context: Context): Boolean {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val confirmed = prefs.getBoolean(KEY_CONFIRMED, true)
        if (confirmed) return false
        val nextPending = prefs.getInt(KEY_PENDING_BOOTS, 0) + 1
        val shouldRevert = shouldRollback(nextPending)
        val editor = prefs.edit().putInt(KEY_PENDING_BOOTS, if (shouldRevert) 0 else nextPending)
        if (shouldRevert) {
            val rollbacks = prefs.getInt(KEY_BOOT_ROLLBACK_COUNT, 0) + 1
            editor.putInt(KEY_BOOT_ROLLBACK_COUNT, rollbacks).putBoolean(KEY_CONFIRMED, true)
        }
        editor.apply()
        return shouldRevert
    }

    fun notifyAppReady(context: Context) {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putInt(KEY_PENDING_BOOTS, 0).putBoolean(KEY_CONFIRMED, true).apply()
    }
}
