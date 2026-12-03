package com.omniplay.app.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import com.omniplay.app.di.ServiceLocator
import com.omniplay.app.model.AppSettings
import com.omniplay.app.model.NetworkShare
import com.omniplay.app.model.SiteProfile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Settings → Export / Import: everything you set up in the app, in one JSON file, to move it to a
 * new install (or another device). The TV provider sign-in isn't included (sign in again).
 *
 * An export from this app restores it all; one from the Windows app brings over what both share
 * (network shares, search sites, TMDb key). Local folders come back only where this install can
 * still read them (Android gives each install its own access: re-add the others).
 */
object SettingsTransfer {
    const val FORMAT = "omniplay-settings"
    private val PREFS = listOf("fetch_options", "finished_items", "player", "resume_positions", "settings_ui", "tv_recent")
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    data class Result(val message: String)

    suspend fun export(context: Context, uri: Uri) = withContext(Dispatchers.IO) {
        val settings = ServiceLocator.settingsRepository.current()
        val prefs = JSONObject()
        for (name in PREFS) {
            val obj = JSONObject()
            for ((k, v) in context.getSharedPreferences(name, Context.MODE_PRIVATE).all) {
                val typed = when (v) {
                    is String -> JSONObject().put("t", "s").put("v", v)
                    is Boolean -> JSONObject().put("t", "b").put("v", v)
                    is Int -> JSONObject().put("t", "i").put("v", v)
                    is Long -> JSONObject().put("t", "l").put("v", v)
                    is Float -> JSONObject().put("t", "f").put("v", v.toDouble())
                    is Set<*> -> JSONObject().put("t", "set").put("v", JSONArray(v.map { it.toString() }))
                    else -> null
                }
                typed?.let { obj.put(k, it) }
            }
            prefs.put(name, obj)
        }
        val audio = File(context.filesDir, "audio.json").takeIf { it.exists() }?.readText()?.let { runCatching { JSONObject(it) }.getOrNull() }
        val root = JSONObject()
            .put("format", FORMAT)
            .put("version", 1)
            .put("platform", "android")
            .put("app", context.packageName)
            .put("exportedAt", System.currentTimeMillis())
            .put("settings", JSONObject(json.encodeToString(settings)))
            .put("prefs", prefs)
            .put("audio", audio ?: JSONObject.NULL)
        context.contentResolver.openOutputStream(uri, "wt")?.use { it.write(root.toString(2).toByteArray()) }
            ?: error("Couldn't write the file.")
    }

    suspend fun import(context: Context, uri: Uri): Result = withContext(Dispatchers.IO) {
        val text = context.contentResolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) } ?: error("Couldn't read the file.")
        val root = runCatching { JSONObject(text) }.getOrNull()
        require(root != null && root.optString("format") == FORMAT) { "This isn't an OmniPlay settings file." }
        val repo = ServiceLocator.settingsRepository
        val current = repo.current()
        val incoming = root.optJSONObject("settings") ?: JSONObject()
        if (root.optString("platform") == "android") {
            val s = json.decodeFromString<AppSettings>(incoming.toString())
            // Folders this install can still read; the rest need adding again.
            val readable = context.contentResolver.persistedUriPermissions.map { it.uri.toString() }.toSet()
            val folders = s.localFolders.filter { it.treeUri in readable }
            repo.replaceAll(s.copy(localFolders = folders, deviceId = current.deviceId, deviceName = current.deviceName))
            root.optJSONObject("prefs")?.let { all ->
                for (name in PREFS) {
                    val obj = all.optJSONObject(name) ?: continue
                    val edit = context.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear()
                    for (k in obj.keys()) {
                        val e = obj.getJSONObject(k)
                        when (e.optString("t")) {
                            "s" -> edit.putString(k, e.getString("v"))
                            "b" -> edit.putBoolean(k, e.getBoolean("v"))
                            "i" -> edit.putInt(k, e.getInt("v"))
                            "l" -> edit.putLong(k, e.getLong("v"))
                            "f" -> edit.putFloat(k, e.getDouble("v").toFloat())
                            "set" -> edit.putStringSet(k, e.getJSONArray("v").let { a -> (0 until a.length()).map(a::getString).toSet() })
                        }
                    }
                    edit.commit()
                }
            }
            root.optJSONObject("audio")?.let { File(context.filesDir, "audio.json").writeText(it.toString()) }
            val skipped = s.localFolders.size - folders.size
            Result(
                "Settings imported." +
                    if (skipped > 0) " $skipped local folder${if (skipped == 1) "" else "s"} need adding again (Android gives each install its own folder access)." else ""
            )
        } else {
            // From the Windows app: what both apps have in common.
            val shares = incoming.optJSONArray("networkShares").objects().map { o ->
                NetworkShare(
                    id = o.optString("id").ifEmpty { java.util.UUID.randomUUID().toString() },
                    label = o.optString("label"), host = o.optString("host"), share = o.optString("share"),
                    subPath = o.optString("subPath"), domain = o.optString("domain").ifEmpty { "WORKGROUP" },
                    username = o.optString("username"), password = o.optString("password")
                )
            }
            val sites = incoming.optJSONArray("siteProfiles").objects().map { o ->
                SiteProfile(
                    id = o.optString("id").ifEmpty { java.util.UUID.randomUUID().toString() },
                    label = o.optString("label"), searchUrlTemplate = o.optString("searchUrlTemplate"),
                    resultItemSelector = o.optString("resultItemSelector"), titleSelector = o.optString("titleSelector"),
                    linkSelector = o.optString("linkSelector"), sizeSelector = o.optString("sizeSelector"),
                    seedersSelector = o.optString("seedersSelector"), detailPageLinkSelector = o.optString("detailPageLinkSelector"),
                    useHeadlessBrowser = o.optBoolean("useHeadlessBrowser")
                )
            }
            repo.replaceAll(
                current.copy(
                    networkShares = current.networkShares + shares.filter { s -> current.networkShares.none { it.id == s.id } },
                    siteProfiles = current.siteProfiles + sites.filter { s -> current.siteProfiles.none { it.id == s.id } },
                    tmdbApiKey = incoming.optString("tmdbApiKey").ifEmpty { current.tmdbApiKey }
                )
            )
            Result("Imported from the Windows app: ${shares.size} network share${if (shares.size == 1) "" else "s"}, ${sites.size} search site${if (sites.size == 1) "" else "s"} and the TMDb key. Folders on that PC aren't brought over.")
        }
    }

    private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }

    /** Starts the app afresh so everything picks up the imported settings. */
    fun restart(context: Context) {
        val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        Runtime.getRuntime().exit(0)
    }
}
