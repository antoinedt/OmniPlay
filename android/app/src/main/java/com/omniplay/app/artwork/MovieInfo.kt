package com.omniplay.app.artwork

import android.content.Context
import com.omniplay.app.log.AppLog
import com.omniplay.app.model.MediaItem
import com.omniplay.app.model.NetworkShare
import com.omniplay.app.model.SharedMovie
import com.omniplay.app.model.SharedPerson
import com.omniplay.app.network.SmbSidecar
import com.omniplay.app.ui.components.searchKey
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import java.io.File

/** A file's movie, as saved on this device. */
@Serializable
data class MovieInfo(
    val movie: SharedMovie,
    /** What was asked of TMDb by this device (language, year and names); null when it came from the file next to the video. */
    val askedFor: String? = null,
    val at: Long = 0
)

@Serializable
private data class MovieHit(val id: Long, val title: String? = null, val original_title: String? = null)

@Serializable
private data class MovieHits(val results: List<MovieHit> = emptyList())

@Serializable
private data class MovieGenre(val name: String? = null)

@Serializable
private data class CastMember(val name: String? = null, val character: String? = null, val profile_path: String? = null)

@Serializable
private data class CrewMember(val name: String? = null, val job: String? = null, val profile_path: String? = null)

@Serializable
private data class MovieCredits(val cast: List<CastMember> = emptyList(), val crew: List<CrewMember> = emptyList())

@Serializable
private data class MovieDetails(
    val title: String? = null,
    val overview: String? = null,
    val genres: List<MovieGenre> = emptyList(),
    val release_date: String? = null,
    val runtime: Int? = null,
    val backdrop_path: String? = null,
    val credits: MovieCredits? = null
)

private const val MAX_CAST = 15
/** The crew shown, in this order. */
private val CREW_JOBS = listOf("Director", "Screenplay", "Writer", "Original Music Composer")
private const val MAX_AGE = 30 * 24 * 60 * 60_000L

private val RELEASE_NOISE = Regex(
    """[(\[]?\b(2160p|1080p|720p|576p|480p|4k|uhd|hdr\d*|x26[45]|h ?26[45]|hevc|av1|web|webrip|web-?dl|bluray|blu-ray|bdrip|brrip|dvdrip|hdtv|remux|repack|proper|multi|vff|vfq|vostfr|truefrench)\b""",
    RegexOption.IGNORE_CASE
)
/** The year closes the title ("Inception (2010)"); one at the very start is part of it ("2001 …"). */
private val CLOSING_YEAR = Regex("""[\s(\[]+(?:19|20)\d{2}\b""")

/**
 * The names to look a movie up by, best first: its whole file name without year and quality
 * ("La Bataille de Gaulle - J'écris ton nom", which tells two parts apart), then its title. A
 * title typed by hand is the only one. Same rules as Windows.
 */
internal fun movieNames(item: MediaItem): List<String> {
    val title = item.title?.trim().orEmpty()
    if (item.titleEdited && title.isNotEmpty()) return listOf(title)
    var name = item.name.substringBeforeLast('.').replace(Regex("[._]+"), " ").replace(Regex("\\s+"), " ").trim()
    RELEASE_NOISE.find(name)?.range?.first?.takeIf { it > 0 }?.let { name = name.substring(0, it) }
    CLOSING_YEAR.findAll(name).lastOrNull()?.range?.first?.takeIf { it > 0 }?.let { name = name.substring(0, it) }
    name = name.replace(Regex("""[\s\-(\[]+$"""), "").trim()
    return listOf(name, title).filter { it.isNotEmpty() }.distinct()
}

/**
 * Descriptions, genres, pictures, cast and crew of the library's movies, by file: from the
 * ".metadata.json" next to the video when another device's Fetch saved them there, else from TMDb
 * in the device's language (English for whatever isn't translated). Kept on this device, so a
 * movie's screen opens at once and offline.
 */
class MovieInfoStore(context: Context, httpClient: OkHttpClient = OkHttpClient()) {
    private val json = Json { ignoreUnknownKeys = true }
    private val file = File(context.filesDir, "movies.json")
    private val tmdb = TmdbClient(httpClient)
    private val lock = Mutex()
    private var loaded = false

    private val _movies = MutableStateFlow<Map<String, MovieInfo>>(emptyMap())
    /** Every movie known so far, by library item id. */
    val movies: StateFlow<Map<String, MovieInfo>> = _movies.asStateFlow()

    /** The movie [item] is; null when nothing is known about it. Throws when TMDb can't be reached and nothing is saved. */
    suspend fun get(item: MediaItem, shares: List<NetworkShare>, apiKey: String): SharedMovie? = withContext(Dispatchers.IO) {
        load()
        val meta = shares.firstOrNull { it.id == item.shareId }?.let { SmbSidecar.read(it, relPath(item)) }
        meta?.movie?.let {
            put(mapOf(item.id to MovieInfo(it, at = System.currentTimeMillis())))
            return@withContext it
        }
        // Gone from the shared file: another device gave it another title, or cleared its info.
        if (meta != null && _movies.value[item.id]?.let { it.askedFor == null } == true) save { it - item.id }
        val saved = _movies.value[item.id]
        if (apiKey.isBlank()) return@withContext saved?.movie
        try {
            fetch(item, item.year, apiKey, saved) ?: saved?.movie
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLog.log("artwork", "movie info for ${item.name} failed: ${e.message}")
            saved?.movie ?: throw e
        }
    }

    /** Looks [item] up on TMDb unless [saved] is a recent answer to the same question; null when TMDb doesn't know it. */
    suspend fun fetch(item: MediaItem, year: String?, apiKey: String, saved: MovieInfo? = null): SharedMovie? = withContext(Dispatchers.IO) {
        load()
        val names = movieNames(item)
        val from = year?.trim()?.ifEmpty { null } ?: guessTitle(item.name).year
        val question = (listOf(tmdb.languages().first(), from.orEmpty()) + names).joinToString("|")
        val now = System.currentTimeMillis()
        if (saved != null && saved.askedFor == question && now - saved.at in 0..MAX_AGE) return@withContext saved.movie
        val id = findMovie(names, from, apiKey) ?: return@withContext null
        val movie = fetchMovie(id, apiKey)
        put(mapOf(item.id to MovieInfo(movie, question, now)))
        movie
    }

    /** [itemId] got another title or year, or its info was cleared. */
    suspend fun forget(itemId: String) = withContext(Dispatchers.IO) {
        load()
        if (itemId in _movies.value) save { it - itemId }
    }

    private fun relPath(item: MediaItem) = item.path.removePrefix("smb://${item.shareId}/")

    /** The movie's TMDb id: a result with exactly one of these names, else the first one of that year. Without either, none: a home video must not get some film's description. */
    private fun findMovie(names: List<String>, year: String?, apiKey: String): Long? {
        val language = tmdb.languages().first()
        var sameYear: Long? = null
        for (from in listOf(year, null).distinct()) {
            for (name in names) {
                val more = if (from != null) arrayOf("year" to from) else emptyArray()
                val hits = tmdb.request<MovieHits>("/search/movie", apiKey, "query" to name, "language" to language, *more)?.results.orEmpty()
                val wanted = searchKey(name)
                hits.firstOrNull { h -> listOfNotNull(h.title, h.original_title).any { searchKey(it) == wanted } }?.let { return it.id }
                if (from != null && sameYear == null) sameYear = hits.firstOrNull()?.id
            }
            if (sameYear != null) return sameYear
        }
        return null
    }

    private fun fetchMovie(id: Long, apiKey: String): SharedMovie {
        var movie = SharedMovie(tmdbId = id)
        for (language in tmdb.languages()) {
            val d = tmdb.request<MovieDetails>("/movie/$id", apiKey, "language" to language, "append_to_response" to "credits") ?: break
            movie = movie.copy(
                title = movie.title ?: d.title?.trim()?.ifEmpty { null },
                year = movie.year ?: d.release_date?.take(4)?.ifEmpty { null },
                genres = movie.genres.ifEmpty { d.genres.mapNotNull { it.name?.ifBlank { null } } },
                overview = movie.overview ?: d.overview?.trim()?.ifEmpty { null },
                backdropUrl = movie.backdropUrl ?: d.backdrop_path?.let { "$TMDB_IMAGES/w1280$it" },
                runtimeMinutes = movie.runtimeMinutes ?: d.runtime?.takeIf { it > 0 },
                cast = movie.cast.ifEmpty { castOf(d) },
                crew = movie.crew.ifEmpty { crewOf(d) }
            )
            if (movie.overview != null && movie.genres.isNotEmpty()) break
        }
        return movie
    }

    private fun photo(path: String?) = path?.let { "$TMDB_IMAGES/w185$it" }

    private fun castOf(d: MovieDetails): List<SharedPerson> = d.credits?.cast.orEmpty()
        .mapNotNull { p -> p.name?.let { SharedPerson(it, p.character?.trim()?.ifEmpty { null }, photo(p.profile_path)) } }
        .take(MAX_CAST)

    /** One entry per person, with all of their jobs ("Director, Screenplay"). */
    private fun crewOf(d: MovieDetails): List<SharedPerson> {
        val people = LinkedHashMap<String, SharedPerson>()
        for (job in CREW_JOBS) for (p in d.credits?.crew.orEmpty()) {
            if (p.job != job || p.name == null) continue
            val label = if (job == "Original Music Composer") "Music" else job
            val had = people[p.name]
            people[p.name] = had?.copy(role = "${had.role}, $label") ?: SharedPerson(p.name, label, photo(p.profile_path))
        }
        return people.values.toList()
    }

    private suspend fun load() = lock.withLock {
        if (loaded) return@withLock
        loaded = true
        runCatching { if (file.exists()) _movies.value = json.decodeFromString<Map<String, MovieInfo>>(file.readText()) }
            .onFailure { AppLog.log("artwork", "couldn't read movie info: ${it.message}") }
    }

    private suspend fun put(found: Map<String, MovieInfo>) {
        if (found.isNotEmpty()) save { it + found }
    }

    private suspend fun save(change: (Map<String, MovieInfo>) -> Map<String, MovieInfo>) = lock.withLock {
        _movies.update(change)
        runCatching { file.writeText(json.encodeToString(_movies.value)) }
            .onFailure { AppLog.log("artwork", "couldn't save movie info: ${it.message}") }
    }
}
