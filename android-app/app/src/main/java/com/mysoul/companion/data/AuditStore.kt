package com.mysoul.companion.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class AuditRecord(
    val id: String,
    val timestamp: Long,
    val source: String,
    val tool: String,
    val argsJson: String,
    val ok: Boolean,
    val durationMs: Long,
    val summary: String,
)

class AuditStore(context: Context) : SQLiteOpenHelper(context, "mysoul_audit.db", null, 1) {
    private val _records = MutableStateFlow<List<AuditRecord>>(emptyList())
    val records: StateFlow<List<AuditRecord>> = _records.asStateFlow()

    init {
        _records.value = loadRecent(250)
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE audit (
                id TEXT PRIMARY KEY,
                ts INTEGER NOT NULL,
                source TEXT NOT NULL,
                tool TEXT NOT NULL,
                args TEXT NOT NULL,
                ok INTEGER NOT NULL,
                duration_ms INTEGER NOT NULL,
                summary TEXT NOT NULL
            )
            """.trimIndent(),
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS audit")
        onCreate(db)
    }

    @Synchronized
    fun record(entry: AuditRecord) {
        runCatching {
            val cv = ContentValues().apply {
                put("id", entry.id)
                put("ts", entry.timestamp)
                put("source", entry.source)
                put("tool", entry.tool)
                put("args", entry.argsJson.take(1000))
                put("ok", if (entry.ok) 1 else 0)
                put("duration_ms", entry.durationMs)
                put("summary", entry.summary.take(400))
            }
            writableDatabase.insertWithOnConflict("audit", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            writableDatabase.execSQL(
                "DELETE FROM audit WHERE id NOT IN (SELECT id FROM audit ORDER BY ts DESC LIMIT 300)",
            )
        }
        val next = listOf(entry) + _records.value.filterNot { it.id == entry.id }
        _records.value = next.take(250)
    }

    @Synchronized
    fun clear() {
        runCatching { writableDatabase.delete("audit", null, null) }
        _records.value = emptyList()
    }

    private fun loadRecent(limit: Int): List<AuditRecord> {
        val out = mutableListOf<AuditRecord>()
        runCatching {
            readableDatabase.rawQuery(
                "SELECT id, ts, source, tool, args, ok, duration_ms, summary FROM audit ORDER BY ts DESC LIMIT ?",
                arrayOf(limit.toString()),
            ).use { c ->
                while (c.moveToNext()) {
                    out.add(
                        AuditRecord(
                            id = c.getString(0),
                            timestamp = c.getLong(1),
                            source = c.getString(2),
                            tool = c.getString(3),
                            argsJson = c.getString(4),
                            ok = c.getInt(5) == 1,
                            durationMs = c.getLong(6),
                            summary = c.getString(7),
                        ),
                    )
                }
            }
        }
        return out
    }
}
