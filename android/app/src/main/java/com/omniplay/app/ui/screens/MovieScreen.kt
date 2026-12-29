package com.omniplay.app.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.omniplay.app.di.ServiceLocator
import com.omniplay.app.log.AppLog
import com.omniplay.app.model.MediaItem
import com.omniplay.app.model.MediaKind
import com.omniplay.app.model.NetworkShare
import com.omniplay.app.model.SharedPerson
import com.omniplay.app.playback.MovieTracks
import com.omniplay.app.playback.ResumeStore
import com.omniplay.app.playback.SubtitleFinder
import com.omniplay.app.playback.TrackChoice
import com.omniplay.app.playback.TrackOption
import com.omniplay.app.playback.usualAudio
import com.omniplay.app.playback.usualSubtitle
import com.omniplay.app.ui.components.displayTitle
import com.omniplay.app.ui.components.displayYear
import com.omniplay.app.ui.components.episodeInfo
import com.omniplay.app.ui.components.titleGradient
import com.omniplay.app.ui.theme.BackgroundDark
import com.omniplay.app.ui.theme.Coral
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private val EDGE = 40.dp
private const val DESCRIPTION_LINES = 5

/** A video that is no episode of a show: what the Movies row holds. */
internal fun isMovie(item: MediaItem) = item.kind == MediaKind.VIDEO && episodeInfo(item) == null

private fun length(ms: Long): String {
    val minutes = (ms + 30_000) / 60_000
    return if (minutes >= 60) "${minutes / 60} h ${minutes % 60} min" else "$minutes min"
}

/**
 * A movie on a TV, laid out like Apple TV's: its picture full screen, with the title, description
 * and Play over it, then its audio and subtitles to pick from, and the cast and crew. The page moves
 * one section at a time, following the remote's focus.
 */
@OptIn(ExperimentalFoundationApi::class, ExperimentalComposeUiApi::class)
@Composable
fun MovieScreen(
    item: MediaItem,
    resume: List<ResumeStore.Entry>,
    tmdbApiKey: String,
    shares: List<NetworkShare>,
    /** False while the player covers this screen; focus returns to Play afterwards. */
    active: Boolean,
    readTracks: suspend (MediaItem) -> MovieTracks,
    onPlay: (MediaItem, TrackChoice, startOver: Boolean) -> Unit,
    onBack: () -> Unit
) {
    BackHandler(enabled = active, onBack = onBack)
    val context = LocalContext.current
    val store = remember { ServiceLocator.movieInfo }
    val saved by store.movies.collectAsState()
    val movie = saved[item.id]?.movie
    var problem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(item.title, item.year, tmdbApiKey, shares) {
        problem = try {
            when {
                store.get(item, shares, tmdbApiKey) != null -> null
                tmdbApiKey.isBlank() -> "No description yet. Fetch this movie's info in OmniPlay on your PC, or add a free TMDb key in Settings."
                else -> "No description found on TMDb."
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            "Couldn't get the description from TMDb."
        }
    }

    var tracks by remember { mutableStateOf<MovieTracks?>(null) }
    var tracksFailed by remember { mutableStateOf(false) }
    LaunchedEffect(item.sizeBytes, item.modifiedAtMillis) {
        tracksFailed = false
        try {
            tracks = readTracks(item)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLog.log("player", "couldn't read the tracks of ${item.name}: $e")
            tracksFailed = true
        }
    }
    // What's picked here; until then, what the player would start with (re-read after playing: a
    // subtitle language picked in the player is remembered).
    var choice by remember { mutableStateOf(TrackChoice()) }
    val preferred = remember(active) { SubtitleFinder.preferredLanguage(context) }
    val audio = choice.audio ?: tracks?.usualAudio()
    val subtitle = choice.subtitle ?: tracks?.usualSubtitle(preferred, audio)

    // Where it was left off, on this TV or another device.
    val entry = resume.firstOrNull { it.itemId == item.id }
    var position by remember { mutableStateOf(entry?.positionMs) }
    LaunchedEffect(active) { if (active) position = ResumeStore(context).load(item) }
    val duration = tracks?.durationMs ?: entry?.durationMs?.takeIf { it > 0 } ?: movie?.runtimeMinutes?.let { it * 60_000L }

    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val playFocus = remember { FocusRequester() }
    LaunchedEffect(active) {
        if (!active) return@LaunchedEffect
        repeat(5) {
            withFrameNanos { }
            if (runCatching { playFocus.requestFocus() }.isSuccess) return@LaunchedEffect
        }
    }
    // The page's own scrolling goes by whole sections (below), rows keep the usual one.
    val usualScrolling = LocalBringIntoViewSpec.current
    val bySection = remember {
        object : BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = 0f
        }
    }

    val title = (if (item.titleEdited) null else movie?.title) ?: displayTitle(item)
    BoxWithConstraints(Modifier.fillMaxSize().background(BackgroundDark)) {
        val screen = maxHeight
        if (movie?.backdropUrl != null) {
            AsyncImage(model = movie.backdropUrl, contentDescription = null, contentScale = ContentScale.Crop, alignment = Alignment.TopCenter, modifier = Modifier.fillMaxSize())
        } else item.artworkUrl?.let {
            // No wide picture: the poster, on the right.
            Box(Modifier.fillMaxSize().background(titleGradient(item.name)))
            AsyncImage(
                model = it, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.align(Alignment.TopEnd).padding(top = 40.dp, end = 64.dp).height(340.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(12.dp))
            )
        }
        // Darker on the left and at the bottom, where the text is, and all over once scrolled down.
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to BackgroundDark.copy(alpha = 0.92f), 0.45f to BackgroundDark.copy(alpha = 0.72f), 0.8f to Color.Transparent)))
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.2f to Color.Transparent, 0.85f to BackgroundDark.copy(alpha = 0.94f))))
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = (scroll.value / 300f / density).coerceIn(0f, 0.96f) }.background(BackgroundDark))

        CompositionLocalProvider(LocalBringIntoViewSpec provides bySection) {
            Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
                Column(
                    Modifier.fillMaxWidth()
                        .onFocusChanged { if (it.hasFocus) scope.launch { scroll.animateScrollTo(0) } }
                        // Some of the picture shows above the title: half of what the text leaves free.
                        .layout { measurable, constraints ->
                            val text = measurable.measure(constraints)
                            val above = (((screen - 104.dp).roundToPx() - text.height) / 2).coerceAtLeast(24.dp.roundToPx())
                            layout(text.width, above + text.height) { text.place(0, above) }
                        }
                        .padding(bottom = 22.dp)
                ) {
                    Column(Modifier.padding(horizontal = EDGE)) {
                        Text(
                            title, color = Color.White, fontSize = 34.sp, lineHeight = 40.sp, fontWeight = FontWeight.Bold,
                            maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(640.dp)
                        )
                        val facts = movie?.genres.orEmpty().take(3) + listOfNotNull(item.year ?: movie?.year ?: displayYear(item), duration?.let(::length))
                        if (facts.isNotEmpty()) {
                            Text(
                                facts.joinToString(" · "), style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, modifier = Modifier.padding(top = 6.dp)
                            )
                        }
                        (movie?.overview ?: problem)?.let { Description(title, it) }
                        Row(
                            // Coming up from the tracks lands on Play / Resume, never on Start over.
                            Modifier.padding(top = 10.dp).focusProperties { enter = { playFocus } }.focusGroup(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically
                        ) {
                            val at = position
                            ActionButton(if (at != null) "Resume" else "Play", Modifier.focusRequester(playFocus)) { onPlay(item, choice, false) }
                            if (at != null) {
                                ActionButton("Start over") { onPlay(item, choice, true) }
                                if (duration != null && duration > at) {
                                    Box(Modifier.padding(start = 8.dp).width(110.dp).height(4.dp).clip(RoundedCornerShape(2.dp)).background(Color(0x47FFFFFF))) {
                                        Box(Modifier.fillMaxWidth((at.toFloat() / duration).coerceIn(0.03f, 1f)).fillMaxHeight().background(Coral))
                                    }
                                    Text("${length(duration - at)} left", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                    TrackRow(
                        "Audio", tracks?.audio, audio, if (tracksFailed) "Couldn't read the file" else if (tracks == null) "Reading the file…" else "None"
                    ) { choice = choice.copy(audio = it) }
                    Spacer(Modifier.height(6.dp))
                    TrackRow(
                        "Subtitles", tracks?.subtitles?.takeIf { it.isNotEmpty() }?.let { listOf(TrackChoice.SUBTITLES_OFF) + it }, subtitle,
                        if (tracksFailed) "Couldn't read the file" else if (tracks == null) "Reading the file…" else "None"
                    ) { choice = choice.copy(subtitle = it) }
                }

                val people = movie?.let { it.cast + it.crew }.orEmpty()
                if (people.isNotEmpty()) Column(
                    Modifier.fillMaxWidth().padding(bottom = 32.dp)
                        .onFocusChanged { if (it.hasFocus) scope.launch { scroll.animateScrollTo(scroll.maxValue) } }
                ) {
                    Text("Cast and crew", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = Color.White, modifier = Modifier.padding(horizontal = EDGE))
                    CompositionLocalProvider(LocalBringIntoViewSpec provides usualScrolling) {
                        LazyRow(
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                            contentPadding = PaddingValues(start = EDGE, end = EDGE, top = 12.dp, bottom = 6.dp)
                        ) { items(people) { PersonCard(it) } }
                    }
                }
            }
        }
    }
}

/** The start of the description; when there's more, the remote can go to it and OK shows it whole. */
@Composable
private fun Description(title: String, text: String) {
    var cut by remember(text) { mutableStateOf(false) }
    var whole by remember { mutableStateOf(false) }
    var focused by remember { mutableStateOf(false) }
    Text(
        text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface,
        maxLines = DESCRIPTION_LINES, overflow = TextOverflow.Ellipsis, onTextLayout = { cut = it.hasVisualOverflow },
        // The highlight goes around the text, which stays in line with the title.
        modifier = Modifier.padding(top = 2.dp).offset(x = (-10).dp).width(580.dp)
            .onFocusChanged { focused = it.isFocused }
            .clip(RoundedCornerShape(10.dp))
            .background(if (focused) Color(0x33FFFFFF) else Color.Transparent)
            .clickable(enabled = cut) { whole = true }
            .padding(horizontal = 10.dp, vertical = 6.dp)
    )
    if (whole) Dialog({ whole = false }, DialogProperties(usePlatformDefaultWidth = false)) {
        val panel = remember { FocusRequester() }
        LaunchedEffect(Unit) { runCatching { panel.requestFocus() } }
        Column(
            Modifier.width(680.dp).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh)
                // OK closes it, like Back.
                .focusRequester(panel).clickable(interactionSource = null, indication = null) { whole = false }
                .verticalScroll(rememberScrollState()).padding(28.dp)
        ) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = Color.White)
            Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.padding(top = 12.dp))
        }
    }
}

@Composable
private fun ActionButton(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Text(
        label, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = if (focused) BackgroundDark else Color.White,
        modifier = modifier.onFocusChanged { focused = it.isFocused }
            .clip(RoundedCornerShape(10.dp))
            .background(if (focused) Color.White else Color(0x33FFFFFF))
            .clickable(onClick = onClick)
            .padding(horizontal = 26.dp, vertical = 10.dp)
    )
}

/** "Audio  [English 5.1] [French]": all of them, the one that will play marked. OK picks another. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun TrackRow(label: String, options: List<TrackOption>?, current: TrackOption?, otherwise: String, onPick: (TrackOption) -> Unit) {
    val currentFocus = remember { FocusRequester() }
    Row(Modifier.fillMaxWidth().height(34.dp).padding(start = EDGE), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(78.dp))
        if (options.isNullOrEmpty()) {
            Text(otherwise, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            return@Row
        }
        val marked = options.firstOrNull { it.id == current?.id }
        Row(
            Modifier
                // Coming from another row lands on the marked one.
                .focusProperties { enter = { if (marked != null) currentFocus else FocusRequester.Default } }
                .focusGroup()
                .horizontalScroll(rememberScrollState())
                .padding(end = EDGE),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            options.forEach { o ->
                var focused by remember { mutableStateOf(false) }
                val on = o.id == marked?.id
                val shape = RoundedCornerShape(8.dp)
                Text(
                    if (on) "✓  ${o.label}" else o.label, fontSize = 14.sp, maxLines = 1,
                    color = if (focused) BackgroundDark else if (on) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                    fontWeight = if (on || focused) FontWeight.SemiBold else FontWeight.Normal,
                    modifier = (if (on) Modifier.focusRequester(currentFocus) else Modifier)
                        .onFocusChanged { focused = it.isFocused }
                        .clip(shape)
                        .background(if (focused) Color.White else if (on) Color(0x33FFFFFF) else Color(0x14FFFFFF))
                        .clickable { onPick(o) }
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                )
            }
        }
    }
}

@Composable
private fun PersonCard(person: SharedPerson) {
    var focused by remember { mutableStateOf(false) }
    Column(
        Modifier.width(104.dp).onFocusChanged { focused = it.isFocused }.focusable(),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(
            Modifier.size(92.dp).scale(if (focused) 1.05f else 1f).clip(CircleShape).background(titleGradient(person.name))
                .then(if (focused) Modifier.border(3.dp, Coral, CircleShape) else Modifier),
            contentAlignment = Alignment.Center
        ) {
            Text(person.name.split(' ').mapNotNull { it.firstOrNull() }.let { listOfNotNull(it.firstOrNull(), it.drop(1).lastOrNull()) }.joinToString(""), color = Color.White, fontSize = 24.sp)
            person.photoUrl?.let { AsyncImage(model = it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
        }
        Text(
            person.name, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold, color = Color.White, textAlign = TextAlign.Center,
            maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp)
        )
        Text(person.role.orEmpty(), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}
