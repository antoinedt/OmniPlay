package com.omniplay.app.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.omniplay.app.model.AppSettings
import com.omniplay.app.model.LocalFolder
import com.omniplay.app.model.NetworkShare
import com.omniplay.app.model.SiteProfile
import com.omniplay.app.model.TransferTarget
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private val Context.dataStore by preferencesDataStore(name = "omniplay_settings")
private val SETTINGS_KEY = stringPreferencesKey("app_settings_json")
private val json = Json { ignoreUnknownKeys = true }

/** DataStore-backed config: network shares and search-site profiles. Nothing is scanned/fetched until added here. */
class SettingsRepository(private val context: Context) {

    val settingsFlow = context.dataStore.data.map { prefs ->
        prefs[SETTINGS_KEY]?.let {
            runCatching { json.decodeFromString<AppSettings>(it) }.getOrDefault(AppSettings())
        } ?: AppSettings()
    }

    suspend fun current(): AppSettings = settingsFlow.first()

    private suspend fun update(transform: (AppSettings) -> AppSettings) {
        context.dataStore.edit { prefs ->
            val existing = prefs[SETTINGS_KEY]?.let {
                runCatching { json.decodeFromString<AppSettings>(it) }.getOrDefault(AppSettings())
            } ?: AppSettings()
            prefs[SETTINGS_KEY] = json.encodeToString(transform(existing))
        }
    }

    suspend fun addLocalFolder(folder: LocalFolder) = update { it.copy(localFolders = it.localFolders + folder) }

    suspend fun updateLocalFolder(folder: LocalFolder) =
        update { it.copy(localFolders = it.localFolders.map { f -> if (f.id == folder.id) folder else f }) }

    suspend fun removeLocalFolder(id: String) = update { it.copy(localFolders = it.localFolders.filterNot { f -> f.id == id }) }

    suspend fun addShare(share: NetworkShare) = update { it.copy(networkShares = it.networkShares + share) }

    suspend fun updateShare(share: NetworkShare) =
        update { it.copy(networkShares = it.networkShares.map { s -> if (s.id == share.id) share else s }) }

    suspend fun removeShare(id: String) = update { it.copy(networkShares = it.networkShares.filterNot { s -> s.id == id }) }

    suspend fun addSiteProfile(profile: SiteProfile) = update { it.copy(siteProfiles = it.siteProfiles + profile) }

    suspend fun updateSiteProfile(profile: SiteProfile) =
        update { it.copy(siteProfiles = it.siteProfiles.map { p -> if (p.id == profile.id) profile else p }) }

    suspend fun removeSiteProfile(id: String) = update { it.copy(siteProfiles = it.siteProfiles.filterNot { p -> p.id == id }) }

    suspend fun setFolderExcluded(key: String, excluded: Boolean) = update {
        val rest = it.excludedFolders - key
        it.copy(excludedFolders = if (excluded) rest + key else rest)
    }

    suspend fun setShowExcludedFolders(show: Boolean) = update { it.copy(showExcludedFolders = show) }

    suspend fun shareById(id: String): NetworkShare? = current().networkShares.find { it.id == id }

    suspend fun updateTmdbApiKey(tmdbApiKey: String) = update { it.copy(tmdbApiKey = tmdbApiKey) }

    /** Everything at once (Settings → Import). */
    suspend fun replaceAll(settings: AppSettings) = update { settings }

    suspend fun updateTorrentTarget(target: TransferTarget) = update { it.copy(torrentTarget = target) }

    suspend fun updateRemote(deviceName: String, remoteShareId: String) =
        update { it.copy(deviceName = deviceName.trim(), remoteShareId = remoteShareId) }

    suspend fun ensureDeviceId() {
        if (current().deviceId.isBlank()) update { if (it.deviceId.isBlank()) it.copy(deviceId = java.util.UUID.randomUUID().toString()) else it }
    }
}
