package com.mysoul.companion.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class AppPrefs(context: Context) {
    private val prefs: SharedPreferences = createSecurePrefs(context)

    private val _serverUrl = MutableStateFlow(prefs.getString(KEY_SERVER_URL, "") ?: "")
    val serverUrl: StateFlow<String> = _serverUrl.asStateFlow()

    private val _apiKey = MutableStateFlow(prefs.getString(KEY_API_KEY, "") ?: "")
    val apiKey: StateFlow<String> = _apiKey.asStateFlow()

    private val _approvalRequiredTools = MutableStateFlow(
        prefs.getStringSet(KEY_APPROVAL_TOOLS, emptySet())?.toSet() ?: emptySet(),
    )
    val approvalRequiredTools: StateFlow<Set<String>> = _approvalRequiredTools.asStateFlow()

    private val _keepScreenAwake = MutableStateFlow(prefs.getBoolean(KEY_KEEP_AWAKE, false))
    val keepScreenAwake: StateFlow<Boolean> = _keepScreenAwake.asStateFlow()

    private val _ecoMode = MutableStateFlow(prefs.getBoolean(KEY_ECO_MODE, true))
    val ecoMode: StateFlow<Boolean> = _ecoMode.asStateFlow()

    fun setConnection(url: String, token: String) {
        val cleanUrl = url.trim().trimEnd('/')
        val cleanToken = token.trim()
        prefs.edit()
            .putString(KEY_SERVER_URL, cleanUrl)
            .putString(KEY_API_KEY, cleanToken)
            .apply()
        _serverUrl.value = cleanUrl
        _apiKey.value = cleanToken
    }

    fun setToolApprovalRequired(toolName: String, required: Boolean) {
        val next = _approvalRequiredTools.value.toMutableSet()
        if (required) next.add(toolName) else next.remove(toolName)
        prefs.edit().putStringSet(KEY_APPROVAL_TOOLS, next).apply()
        _approvalRequiredTools.value = next.toSet()
    }

    fun setAllApprovalTools(tools: Set<String>) {
        prefs.edit().putStringSet(KEY_APPROVAL_TOOLS, tools).apply()
        _approvalRequiredTools.value = tools.toSet()
    }

    fun setKeepScreenAwake(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_KEEP_AWAKE, enabled).apply()
        _keepScreenAwake.value = enabled
    }

    fun setEcoMode(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_ECO_MODE, enabled).apply()
        _ecoMode.value = enabled
    }

    fun requiresApproval(toolName: String): Boolean = _approvalRequiredTools.value.contains(toolName)

    private fun createSecurePrefs(context: Context): SharedPreferences {
        return try {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                context,
                "mysoul_secure_prefs",
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
        } catch (_: Throwable) {
            context.getSharedPreferences("mysoul_prefs_fallback", Context.MODE_PRIVATE)
        }
    }

    companion object {
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_API_KEY = "api_key"
        private const val KEY_APPROVAL_TOOLS = "approval_tools"
        private const val KEY_KEEP_AWAKE = "keep_awake"
        private const val KEY_ECO_MODE = "eco_mode"
    }
}
