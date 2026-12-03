package com.omniplay.app.tv

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * The last channel list and day of listings, saved in the app's files, so the TV guide (and
 * Home's "On now") show at once on launch while fresh listings load in the background.
 */
class TvGuideCache(context: Context) {
    private val file = File(context.applicationContext.filesDir, "tv_guide_cache.json")

    data class Saved(val savedAt: Long, val dayStart: Long, val channels: List<TvChannel>, val programs: Map<Int, List<TvProgram>>)

    fun load(): Saved? = runCatching {
        if (!file.exists()) return null
        val root = JSONObject(file.readText())
        val channels = root.getJSONArray("channels").let { a ->
            (0 until a.length()).map { i ->
                val c = a.getJSONObject(i)
                TvChannel(c.getInt("id"), if (c.has("number")) c.getInt("number") else null, c.getString("name"), c.optString("logo").ifEmpty { null })
            }
        }
        val programs = HashMap<Int, List<TvProgram>>()
        val byChannel = root.getJSONObject("programs")
        for (key in byChannel.keys()) {
            val a = byChannel.getJSONArray(key)
            programs[key.toInt()] = (0 until a.length()).map { i ->
                val p = a.getJSONObject(i)
                TvProgram(
                    key = p.getString("k"),
                    channelId = key.toInt(),
                    title = p.getString("t"),
                    episode = p.optString("e").ifEmpty { null },
                    description = p.optString("d").ifEmpty { null },
                    start = p.getLong("s"),
                    end = p.getLong("x"),
                    imageUrl = p.optString("i").ifEmpty { null }
                )
            }
        }
        Saved(root.getLong("savedAt"), root.getLong("dayStart"), channels, programs)
    }.getOrNull()

    fun save(dayStart: Long, channels: List<TvChannel>, programs: Map<Int, List<TvProgram>>) {
        runCatching {
            val root = JSONObject()
                .put("savedAt", System.currentTimeMillis())
                .put("dayStart", dayStart)
                .put("channels", JSONArray().apply {
                    channels.forEach { c ->
                        put(JSONObject().put("id", c.id).put("name", c.name).apply {
                            c.number?.let { put("number", it) }
                            c.logoUrl?.let { put("logo", it) }
                        })
                    }
                })
                .put("programs", JSONObject().apply {
                    programs.forEach { (id, list) ->
                        put(id.toString(), JSONArray().apply {
                            list.forEach { p ->
                                put(JSONObject().put("k", p.key).put("t", p.title).put("s", p.start).put("x", p.end).apply {
                                    p.episode?.let { put("e", it) }
                                    p.description?.let { put("d", it) }
                                    p.imageUrl?.let { put("i", it) }
                                })
                            }
                        })
                    }
                })
            val tmp = File(file.parentFile, file.name + ".tmp")
            tmp.writeText(root.toString())
            tmp.renameTo(file)
        }
    }

    fun clear() {
        file.delete()
    }
}
