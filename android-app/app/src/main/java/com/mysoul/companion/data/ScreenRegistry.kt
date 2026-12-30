package com.mysoul.companion.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject

data class ScreenRoute(
    val id: String,
    val label: String,
    val builtIn: Boolean,
    val intentAction: String? = null,
    val intentPackage: String? = null,
    val intentClass: String? = null,
    val dataUriTemplate: String? = null,
    val fallbackSteps: JSONArray? = null,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("label", label)
        put("builtIn", builtIn)
        put("hasDirectIntent", !intentAction.isNullOrBlank() || !intentClass.isNullOrBlank())
        put("hasFallbackMacro", fallbackSteps != null && fallbackSteps.length() > 0)
        if (!intentAction.isNullOrBlank()) put("action", intentAction)
        if (!intentPackage.isNullOrBlank()) put("packageName", intentPackage)
        if (!intentClass.isNullOrBlank()) put("className", intentClass)
        if (!dataUriTemplate.isNullOrBlank()) put("dataUri", dataUriTemplate)
    }
}

class ScreenRegistry(context: Context) : SQLiteOpenHelper(context, "mysoul_screens.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE custom_screens (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                intent_action TEXT,
                intent_package TEXT,
                intent_class TEXT,
                data_uri TEXT,
                steps_json TEXT
            )
            """.trimIndent(),
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS custom_screens")
        onCreate(db)
    }

    fun listAll(): List<ScreenRoute> {
        val map = LinkedHashMap<String, ScreenRoute>()
        for (r in builtInRoutes) map[r.id] = r
        for (r in loadCustom()) map[r.id] = r
        return map.values.toList()
    }

    fun find(id: String): ScreenRoute? {
        val key = id.trim().lowercase()
        loadCustom().firstOrNull { it.id == key }?.let { return it }
        return builtInRoutes.firstOrNull { it.id == key }
    }

    @Synchronized
    fun saveCustom(route: ScreenRoute) {
        val cv = ContentValues().apply {
            put("id", route.id.trim().lowercase())
            put("label", route.label.trim())
            put("intent_action", route.intentAction)
            put("intent_package", route.intentPackage)
            put("intent_class", route.intentClass)
            put("data_uri", route.dataUriTemplate)
            put("steps_json", route.fallbackSteps?.toString())
        }
        writableDatabase.insertWithOnConflict("custom_screens", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun loadCustom(): List<ScreenRoute> {
        val out = mutableListOf<ScreenRoute>()
        runCatching {
            readableDatabase.rawQuery(
                "SELECT id, label, intent_action, intent_package, intent_class, data_uri, steps_json FROM custom_screens",
                null,
            ).use { c ->
                while (c.moveToNext()) {
                    val stepsStr = c.getString(6)
                    out.add(
                        ScreenRoute(
                            id = c.getString(0),
                            label = c.getString(1),
                            builtIn = false,
                            intentAction = c.getString(2),
                            intentPackage = c.getString(3),
                            intentClass = c.getString(4),
                            dataUriTemplate = c.getString(5),
                            fallbackSteps = stepsStr?.takeIf { it.isNotBlank() }?.let { runCatching { JSONArray(it) }.getOrNull() },
                        ),
                    )
                }
            }
        }
        return out
    }

    companion object {
        private fun step(vararg pairs: Pair<String, Any>): JSONObject =
            JSONObject().apply { for ((k, v) in pairs) put(k, v) }

        private fun batterySubMacro(target: String, extraTarget: String? = null): JSONArray = JSONArray().apply {
            put(step("type" to "open_screen", "id" to "settings"))
            put(step("type" to "wait", "ms" to 500))
            put(step("type" to "scroll_to", "text" to "Battery", "direction" to "up", "maxScrolls" to 4))
            put(step("type" to "tap", "text" to "Battery", "exact" to true))
            put(step("type" to "wait", "ms" to 600))
            put(step("type" to "scroll_to", "text" to target, "direction" to "up", "maxScrolls" to 4))
            put(step("type" to "tap", "text" to target, "exact" to true))
            if (extraTarget != null) {
                put(step("type" to "wait_for_text", "text" to extraTarget, "timeoutMs" to 4000))
                put(step("type" to "tap", "text" to extraTarget, "exact" to true))
            }
        }

        val builtInRoutes: List<ScreenRoute> = listOf(
            // Standard Android Settings (Direct Intents ~50-100ms)
            ScreenRoute("settings", "Settings Home", true, intentAction = Settings.ACTION_SETTINGS),
            ScreenRoute("wifi", "Wi-Fi Settings", true, intentAction = Settings.ACTION_WIFI_SETTINGS),
            ScreenRoute("bluetooth", "Bluetooth Settings", true, intentAction = Settings.ACTION_BLUETOOTH_SETTINGS),
            ScreenRoute("airplane", "Airplane Mode Settings", true, intentAction = Settings.ACTION_AIRPLANE_MODE_SETTINGS),
            ScreenRoute("mobile_data", "Mobile Network Settings", true, intentAction = Settings.ACTION_DATA_ROAMING_SETTINGS),
            ScreenRoute("hotspot", "Hotspot / Tethering", true, intentAction = "android.settings.TETHER_SETTINGS"),
            ScreenRoute("vpn", "VPN Settings", true, intentAction = Settings.ACTION_VPN_SETTINGS),
            ScreenRoute("display", "Display Settings", true, intentAction = Settings.ACTION_DISPLAY_SETTINGS),
            ScreenRoute("sound", "Sound & Vibration", true, intentAction = Settings.ACTION_SOUND_SETTINGS),
            ScreenRoute("dnd", "Do Not Disturb Access", true, intentAction = Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS),
            ScreenRoute("storage", "Storage Settings", true, intentAction = Settings.ACTION_INTERNAL_STORAGE_SETTINGS),
            ScreenRoute("location", "Location Settings", true, intentAction = Settings.ACTION_LOCATION_SOURCE_SETTINGS),
            ScreenRoute("security", "Security Settings", true, intentAction = Settings.ACTION_SECURITY_SETTINGS),
            ScreenRoute("privacy", "Privacy Settings", true, intentAction = Settings.ACTION_PRIVACY_SETTINGS),
            ScreenRoute("apps", "Apps List", true, intentAction = Settings.ACTION_APPLICATION_SETTINGS),
            ScreenRoute("manage_apps", "Manage All Apps", true, intentAction = Settings.ACTION_MANAGE_ALL_APPLICATIONS_SETTINGS),
            ScreenRoute("app_info", "App Info (pass packageName)", true, intentAction = Settings.ACTION_APPLICATION_DETAILS_SETTINGS, dataUriTemplate = "package:{packageName}"),
            ScreenRoute("app_notifications", "App Notifications (pass packageName)", true, intentAction = Settings.ACTION_APP_NOTIFICATION_SETTINGS),
            ScreenRoute("default_apps", "Default Apps", true, intentAction = Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS),
            ScreenRoute("accessibility", "Accessibility Settings", true, intentAction = Settings.ACTION_ACCESSIBILITY_SETTINGS),
            ScreenRoute("notifications", "Notification Listener Access", true, intentAction = Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS),
            ScreenRoute("all_files", "All Files Access", true, intentAction = Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION),
            ScreenRoute("write_settings", "Modify System Settings", true, intentAction = Settings.ACTION_MANAGE_WRITE_SETTINGS),
            ScreenRoute("usage_access", "Usage Stats Access", true, intentAction = Settings.ACTION_USAGE_ACCESS_SETTINGS),
            ScreenRoute("battery_optimization", "Battery Optimization List", true, intentAction = Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            ScreenRoute("date_time", "Date & Time", true, intentAction = Settings.ACTION_DATE_SETTINGS),
            ScreenRoute("language", "Language & Locale", true, intentAction = Settings.ACTION_LOCALE_SETTINGS),
            ScreenRoute("accounts", "Accounts & Sync", true, intentAction = Settings.ACTION_SYNC_SETTINGS),
            ScreenRoute("about_phone", "About Phone", true, intentAction = Settings.ACTION_DEVICE_INFO_SETTINGS),

            // Samsung One UI Battery / Device Care (Direct Intent + instant local macro fallback)
            ScreenRoute(
                id = "battery",
                label = "Battery Settings",
                builtIn = true,
                intentAction = "com.samsung.android.sm.ACTION_BATTERY",
                fallbackSteps = JSONArray().apply {
                    put(step("type" to "open_screen", "id" to "settings"))
                    put(step("type" to "wait", "ms" to 500))
                    put(step("type" to "scroll_to", "text" to "Battery", "direction" to "up", "maxScrolls" to 4))
                    put(step("type" to "tap", "text" to "Battery", "exact" to true))
                },
            ),
            ScreenRoute(
                id = "power_saving",
                label = "Battery Power Saving",
                builtIn = true,
                intentAction = Settings.ACTION_BATTERY_SAVER_SETTINGS,
                fallbackSteps = batterySubMacro("Power saving"),
            ),
            ScreenRoute(
                id = "background_limits",
                label = "Samsung Background Usage Limits",
                builtIn = true,
                intentAction = "com.samsung.android.sm.ACTION_BATTERY_USAGE_LIMITS",
                fallbackSteps = batterySubMacro("Background usage limits"),
            ),
            ScreenRoute(
                id = "deep_sleep",
                label = "Samsung Deep Sleeping Apps",
                builtIn = true,
                intentPackage = "com.samsung.android.lool",
                intentClass = "com.samsung.android.sm.battery.ui.usage.CheckableAppListActivity",
                fallbackSteps = batterySubMacro("Background usage limits", "Deep sleeping apps"),
            ),
            ScreenRoute(
                id = "sleeping_apps",
                label = "Samsung Sleeping Apps",
                builtIn = true,
                fallbackSteps = batterySubMacro("Background usage limits", "Sleeping apps"),
            ),
            ScreenRoute(
                id = "never_sleeping_apps",
                label = "Samsung Never Auto Sleeping Apps",
                builtIn = true,
                fallbackSteps = batterySubMacro("Background usage limits", "Never auto sleeping apps"),
            ),
            ScreenRoute(
                id = "charging_settings",
                label = "Samsung Charging Settings",
                builtIn = true,
                fallbackSteps = batterySubMacro("Charging settings"),
            ),
            ScreenRoute(
                id = "battery_protection",
                label = "Samsung Battery Protection",
                builtIn = true,
                fallbackSteps = batterySubMacro("Battery protection"),
            ),
        )
    }
}
