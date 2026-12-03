package com.omniplay.app.audio

import android.content.Context
import android.util.Xml
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import org.xmlpull.v1.XmlPullParser
import java.io.File
import java.io.IOException
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.concurrent.TimeUnit

/** An internet radio station (from Radio Browser, a free, open directory of stations). */
@Serializable
data class RadioStation(
    val id: String,
    val name: String,
    val url: String,
    val favicon: String? = null,
    val country: String? = null,
    val codec: String? = null,
    val bitrate: Int = 0
)

/** A podcast followed in Audio (its RSS feed). */
@Serializable
data class Podcast(val feedUrl: String, val title: String, val author: String? = null, val artwork: String? = null)

@Serializable
data class Episode(
    val id: String,
    val feedUrl: String,
    val podcastTitle: String,
    val title: String,
    val url: String,
    val published: Long = 0,
    val durationSec: Long = 0,
    val artwork: String? = null
)

/** Where an episode was left (Home's "Continue listening"). */
@Serializable
data class EpisodeProgress(val episode: Episode, val positionMs: Long, val durationMs: Long, val updatedAt: Long, val finished: Boolean = false)

@Serializable
data class AudioState(
    val stations: List<RadioStation> = emptyList(),
    val podcasts: List<Podcast> = emptyList(),
    val progress: List<EpisodeProgress> = emptyList()
)

/**
 * Audio: saved radio stations, followed podcasts and where each episode was left — kept on this
 * device (filesDir/audio.json). Searches use Radio Browser (stations) and Apple's podcast
 * directory (both free, no key); episodes come from each podcast's own RSS feed.
 */
class AudioLibrary(context: Context) {
    private val file = File(context.filesDir, "audio.json")
    private val json = Json { ignoreUnknownKeys = true }
    private val http = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).followRedirects(true).build()

    private val _state = MutableStateFlow(load())
    val state: StateFlow<AudioState> = _state.asStateFlow()

    private fun load(): AudioState = runCatching { json.decodeFromString<AudioState>(file.readText()) }.getOrDefault(AudioState()).let { s ->
        s.copy(stations = s.stations.distinctBy { it.id }, podcasts = s.podcasts.distinctBy { it.feedUrl })
    }

    private fun save(next: AudioState) {
        _state.value = next
        runCatching { file.writeText(json.encodeToString(next)) }
    }

    private fun update(change: (AudioState) -> AudioState) = synchronized(this) { save(change(_state.value)) }

    // ---- Radio ----

    fun isSaved(station: RadioStation) = _state.value.stations.any { it.id == station.id }

    fun toggleStation(station: RadioStation) = update { s ->
        if (s.stations.any { it.id == station.id }) s.copy(stations = s.stations.filterNot { it.id == station.id })
        else s.copy(stations = s.stations + station)
    }

    /** Stations by name (most listened first), from Radio Browser's mirrors in turn. */
    suspend fun searchStations(query: String): List<RadioStation> = withContext(Dispatchers.IO) {
        val q = URLEncoder.encode(query.trim(), "UTF-8")
        var last: Exception? = null
        for (host in RADIO_HOSTS) {
            try {
                val body = get("https://$host/json/stations/search?name=$q&limit=50&hidebroken=true&order=clickcount&reverse=true")
                return@withContext json.parseToJsonElement(body).jsonArray.mapNotNull { e ->
                    val o = e.jsonObject
                    val url = o.str("url_resolved") ?: o.str("url") ?: return@mapNotNull null
                    RadioStation(
                        id = o.str("stationuuid") ?: url,
                        name = o.str("name")?.trim().orEmpty().ifEmpty { url },
                        url = url,
                        favicon = o.str("favicon"),
                        country = o.str("countrycode") ?: o.str("country"),
                        codec = o.str("codec"),
                        bitrate = o["bitrate"]?.jsonPrimitive?.intOrNull ?: 0
                    )
                }.distinctBy { it.id }
            } catch (e: Exception) {
                last = e
            }
        }
        throw last ?: IOException("The station directory didn't answer.")
    }

    // ---- Podcasts ----

    fun isFollowed(feedUrl: String) = _state.value.podcasts.any { it.feedUrl == feedUrl }

    fun follow(podcast: Podcast) = update { s -> if (s.podcasts.any { it.feedUrl == podcast.feedUrl }) s else s.copy(podcasts = s.podcasts + podcast) }

    fun unfollow(feedUrl: String) = update { s -> s.copy(podcasts = s.podcasts.filterNot { it.feedUrl == feedUrl }) }

    /** Podcasts by name, from Apple's podcast directory. */
    suspend fun searchPodcasts(query: String): List<Podcast> = withContext(Dispatchers.IO) {
        val body = get("https://itunes.apple.com/search?media=podcast&entity=podcast&limit=30&term=${URLEncoder.encode(query.trim(), "UTF-8")}")
        json.parseToJsonElement(body).jsonObject["results"]?.jsonArray.orEmpty().mapNotNull { e ->
            val o = e.jsonObject
            val feed = o.str("feedUrl") ?: return@mapNotNull null
            Podcast(feed, o.str("collectionName") ?: feed, o.str("artistName"), o.str("artworkUrl600") ?: o.str("artworkUrl100"))
        }.distinctBy { it.feedUrl }
    }

    /** A podcast and its episodes (newest first), read from its RSS feed. */
    suspend fun fetchFeed(feedUrl: String): Pair<Podcast, List<Episode>> = withContext(Dispatchers.IO) {
        parseFeed(feedUrl, get(feedUrl))
    }

    // ---- Progress ----

    fun progressOf(episodeId: String): EpisodeProgress? = _state.value.progress.firstOrNull { it.episode.id == episodeId }

    fun saveProgress(episode: Episode, positionMs: Long, durationMs: Long) = update { s ->
        // Within the last 30 s (or 97 %): finished.
        val finished = durationMs > 0 && (positionMs >= durationMs - 30_000 || positionMs >= durationMs * 0.97)
        val entry = EpisodeProgress(episode, positionMs, durationMs, System.currentTimeMillis(), finished)
        s.copy(progress = (listOf(entry) + s.progress.filterNot { it.episode.id == episode.id }).take(300))
    }

    /** Episodes started and not finished, most recent first. */
    fun continueListening(s: AudioState = _state.value): List<EpisodeProgress> =
        s.progress.filter { !it.finished && it.positionMs > 15_000 }.sortedByDescending { it.updatedAt }

    // ---- helpers ----

    private fun get(url: String): String {
        val req = Request.Builder().url(url).header("User-Agent", "OmniPlay/1.0 (Android)").build()
        return http.newCall(req).execute().use { r ->
            if (!r.isSuccessful) throw IOException("HTTP ${r.code}")
            r.body?.string() ?: throw IOException("Empty answer")
        }
    }

    private fun JsonObject.str(key: String): String? =
        this[key]?.let { runCatching { it.jsonPrimitive.content }.getOrNull() }?.takeIf { it.isNotBlank() && it != "null" }

    companion object {
        private val RADIO_HOSTS = listOf("de1.api.radio-browser.info", "fi1.api.radio-browser.info", "de2.api.radio-browser.info", "all.api.radio-browser.info")

        private val DATE_FORMATS = listOf("EEE, dd MMM yyyy HH:mm:ss Z", "EEE, dd MMM yyyy HH:mm:ss zzz", "EEE, d MMM yyyy HH:mm:ss Z", "dd MMM yyyy HH:mm:ss Z")

        private fun parseDate(text: String): Long {
            for (f in DATE_FORMATS) runCatching { return SimpleDateFormat(f, Locale.US).parse(text.trim())!!.time }
            return 0
        }

        /** "1:02:03", "62:03" or "3723" → seconds. */
        private fun parseDuration(text: String): Long {
            val parts = text.trim().split(':').mapNotNull { it.trim().toDoubleOrNull() }
            if (parts.isEmpty()) return 0
            return parts.fold(0.0) { acc, p -> acc * 60 + p }.toLong()
        }

        fun parseFeed(feedUrl: String, xml: String): Pair<Podcast, List<Episode>> {
            val p = Xml.newPullParser()
            p.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
            p.setInput(xml.reader())
            var title = ""
            var author: String? = null
            var artwork: String? = null
            val items = mutableListOf<MutableMap<String, String>>()
            var item: MutableMap<String, String>? = null
            var depthInImage = false
            var event = p.eventType
            while (event != XmlPullParser.END_DOCUMENT) {
                if (event == XmlPullParser.START_TAG) {
                    val name = p.name
                    when {
                        name == "item" -> item = mutableMapOf()
                        name == "image" -> depthInImage = true
                        name == "enclosure" && item != null -> p.getAttributeValue(null, "url")?.let { item!!["url"] = it }
                        name == "itunes:image" -> p.getAttributeValue(null, "href")?.let { if (item != null) item!!["image"] = it else if (artwork == null) artwork = it }
                        name in setOf("title", "pubDate", "itunes:duration", "guid", "itunes:author") -> {
                            val text = runCatching { p.nextText() }.getOrDefault("").trim()
                            val target = item
                            if (target != null) target.putIfAbsent(name, text)
                            else when (name) {
                                "title" -> if (!depthInImage && title.isEmpty()) title = text
                                "itunes:author" -> author = text
                            }
                        }
                        name == "url" && depthInImage && item == null && artwork == null -> artwork = runCatching { p.nextText().trim() }.getOrNull()
                    }
                } else if (event == XmlPullParser.END_TAG) {
                    when (p.name) {
                        "item" -> { item?.let(items::add); item = null }
                        "image" -> depthInImage = false
                    }
                }
                event = p.next()
            }
            val podcast = Podcast(feedUrl, title.ifEmpty { feedUrl }, author, artwork)
            val episodes = items.mapNotNull { m ->
                val url = m["url"] ?: return@mapNotNull null
                Episode(
                    id = m["guid"]?.takeIf { it.isNotBlank() } ?: url,
                    feedUrl = feedUrl,
                    podcastTitle = podcast.title,
                    title = m["title"].orEmpty().ifEmpty { "Episode" },
                    url = url,
                    published = m["pubDate"]?.let(::parseDate) ?: 0,
                    durationSec = m["itunes:duration"]?.let(::parseDuration) ?: 0,
                    artwork = m["image"] ?: artwork
                )
            }.distinctBy { it.id }.sortedByDescending { it.published }
            return podcast to episodes
        }
    }
}
