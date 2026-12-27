package com.omniplay.app.playback

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.exoplayer.MetadataRetriever
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import java.util.Locale
import java.util.concurrent.TimeUnit

/** One audio or subtitle track of a video ([id] is what the player will know it by, see [trackId]). */
data class TrackOption(val id: String, val label: String, val language: String?, val isDefault: Boolean = false, val isForced: Boolean = false, val channels: Int = 0)

/** What's inside a video file (and, in [subtitles], next to it). */
data class MovieTracks(val audio: List<TrackOption>, val subtitles: List<TrackOption>, val durationMs: Long?)

/** The tracks picked before playing; null = whatever the player picks by itself. */
data class TrackChoice(val audio: TrackOption? = null, val subtitle: TrackOption? = null) {
    /** Before the file is opened: the languages, so the right track is mostly there from the start. */
    fun prepare(parameters: TrackSelectionParameters): TrackSelectionParameters = parameters.buildUpon().apply {
        audio?.language?.let { setPreferredAudioLanguage(it) }
        if (subtitle == SUBTITLES_OFF) setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        else subtitle?.language?.let { setPreferredTextLanguage(it) }
    }.build()

    /** Once its [tracks] are known: exactly the ones picked (a language can have several). */
    fun select(tracks: Tracks, parameters: TrackSelectionParameters): TrackSelectionParameters = parameters.buildUpon().apply {
        for (wanted in listOfNotNull(audio, subtitle)) for (group in tracks.groups) for (i in 0 until group.length) {
            if (group.type != C.TRACK_TYPE_AUDIO && group.type != C.TRACK_TYPE_TEXT) continue
            if ((group.type == C.TRACK_TYPE_AUDIO) != (wanted === audio)) continue
            if (trackId(group.getTrackFormat(i)) == wanted.id) setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, i))
        }
    }.build()

    companion object {
        val SUBTITLES_OFF = TrackOption("off", "Off", null)
    }
}

/** A track's id in its file: with subtitle files added, the player puts the number of the file in front ("0:2"). */
private fun trackId(format: Format): String = format.id.orEmpty().replace(Regex("^\\d+:"), "")

@OptIn(UnstableApi::class)
object MovieTrackReader {
    private const val TIMEOUT_S = 20L

    /** Reads the start of the file only. Throws when it can't be read. */
    suspend fun read(context: Context, url: String, source: DataSource.Factory): MovieTracks = runInterruptible(Dispatchers.IO) {
        MetadataRetriever.Builder(context, MediaItem.fromUri(url))
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(context, source)))
            .build().use { retriever ->
                val groups = retriever.retrieveTrackGroups().get(TIMEOUT_S, TimeUnit.SECONDS)
                val duration = runCatching { retriever.retrieveDurationUs().get(TIMEOUT_S, TimeUnit.SECONDS) }.getOrNull()
                val all = (0 until groups.length).flatMap { g -> groups[g].let { group -> (0 until group.length).map { group.type to group.getFormat(it) } } }
                fun formats(type: Int) = all.filter { it.first == type }.map { it.second }
                MovieTracks(
                    audio = distinctLabels(formats(C.TRACK_TYPE_AUDIO).map { option(it, audioLabel(it)) }),
                    subtitles = distinctLabels(formats(C.TRACK_TYPE_TEXT).map { option(it, subtitleLabel(it)) }),
                    durationMs = duration?.takeIf { it != C.TIME_UNSET && it > 0 }?.let { it / 1000 }
                )
            }
    }

    private fun option(f: Format, label: String) = TrackOption(
        trackId(f), label, f.language?.takeIf { it.isNotBlank() && it != C.LANGUAGE_UNDETERMINED },
        isDefault = f.selectionFlags and C.SELECTION_FLAG_DEFAULT != 0,
        isForced = f.selectionFlags and C.SELECTION_FLAG_FORCED != 0 || f.label?.contains("forced", ignoreCase = true) == true,
        channels = f.channelCount.coerceAtLeast(0)
    )

    /** Two tracks that would read the same get a number. */
    fun distinctLabels(options: List<TrackOption>): List<TrackOption> {
        val seen = HashMap<String, Int>()
        return options.map { o ->
            val n = seen.merge(o.label, 1, Int::plus)!!
            if (n > 1) o.copy(label = "${o.label} ($n)") else o
        }
    }

    private fun languageNames(code: String?): List<String> {
        if (code.isNullOrBlank() || code == C.LANGUAGE_UNDETERMINED) return emptyList()
        val locale = Locale.forLanguageTag(code)
        return listOf(locale.getDisplayLanguage(Locale.ENGLISH), locale.getDisplayLanguage(locale)).filter { it.isNotBlank() && it != code }
    }

    /** The name the file gives the track, unless it's a converter's leftovers. */
    private fun ownName(f: Format): String? =
        f.label?.trim()?.takeIf { it.isNotEmpty() && it.length <= 40 && !Regex("(?i)trackid|gpac|handler|[@#]").containsMatchIn(it) }

    private fun nameOf(f: Format): String? {
        val names = languageNames(f.language)
        val own = ownName(f)
        return when {
            own == null -> names.firstOrNull()
            names.isEmpty() || names.any { own.contains(it, ignoreCase = true) } -> own
            else -> "${names.first()} · $own"
        }
    }

    private fun audioLabel(f: Format): String {
        val channels = when (f.channelCount) {
            1 -> "mono"
            2 -> "stereo"
            6 -> "5.1"
            8 -> "7.1"
            else -> null
        }
        val name = nameOf(f) ?: return channels?.replaceFirstChar { it.uppercase() } ?: "Audio"
        return if (channels == null || name.contains(channels, ignoreCase = true)) name else "$name $channels"
    }

    private fun subtitleLabel(f: Format): String {
        val name = nameOf(f) ?: "Subtitles"
        val forced = f.selectionFlags and C.SELECTION_FLAG_FORCED != 0
        return if (forced && !name.contains("forced", ignoreCase = true)) "$name · Forced" else name
    }
}

/** The audio track the player starts with by itself: the file's default one, else this device's language, else the most channels. */
fun MovieTracks.usualAudio(): TrackOption? {
    val own = Locale.getDefault().language
    return audio.maxWithOrNull(compareBy({ it.isDefault }, { baseLanguage(it.language) == own }, { it.channels }))
}

/**
 * The subtitles the player starts with by itself: in the [preferred] language (the one picked last
 * time, "off" for none), else the file's default ones, else those forced in the audio's language,
 * else none. Mirrors PlayerOverlay.
 */
fun MovieTracks.usualSubtitle(preferred: String?, audio: TrackOption?): TrackOption {
    val wanted = baseLanguage(preferred?.takeIf { it != "off" })
    val inLanguage = subtitles.filter { wanted != null && baseLanguage(it.language) == wanted }
    inLanguage.firstOrNull { !it.isForced }?.let { return it }
    val usual = inLanguage.firstOrNull()
        ?: subtitles.firstOrNull { it.isDefault }
        ?: subtitles.firstOrNull { it.isForced && it.language != null && baseLanguage(it.language) == baseLanguage(audio?.language) }
        ?: return TrackChoice.SUBTITLES_OFF
    // Whoever wants subtitles gets the full ones, in whatever language the forced ones are.
    val full = subtitles.firstOrNull { !it.isForced && it.language != null && baseLanguage(it.language) == baseLanguage(usual.language) }
    return if (wanted != null && usual.isForced && full != null) full else usual
}

/** "en", "eng", "en-US"… as one language. */
private fun baseLanguage(code: String?): String? = code?.substringBefore('-')?.lowercase()?.let { Locale(it).language }
