package com.omniplay.app.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Radio
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material.icons.filled.Podcasts
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.omniplay.app.audio.Episode
import com.omniplay.app.audio.Podcast
import com.omniplay.app.audio.RadioStation
import com.omniplay.app.di.ServiceLocator
import com.omniplay.app.ui.components.AppTextField
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

/**
 * Audio: internet radio (search Radio Browser, star stations to keep them) and podcasts (search
 * Apple's directory or paste a feed address, follow, play episodes — each is continued where it
 * was left). Playback continues on other screens (the audio bar).
 */
@Composable
fun AudioScreen(isTv: Boolean) {
    var tab by rememberSaveable { mutableStateOf("radio") }
    var openPodcast by remember { mutableStateOf<Podcast?>(null) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        val podcast = openPodcast
        if (podcast != null) {
            BackHandler { openPodcast = null }
            EpisodesView(podcast) { openPodcast = null }
            return@Column
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 10.dp)) {
            FilterChip(selected = tab == "radio", onClick = { tab = "radio" }, label = { Text("Radio") }, leadingIcon = { Icon(Icons.Filled.Radio, null) })
            FilterChip(selected = tab == "podcasts", onClick = { tab = "podcasts" }, label = { Text("Podcasts") }, leadingIcon = { Icon(Icons.Filled.Podcasts, null) })
        }
        if (tab == "radio") RadioView() else PodcastsView(onOpen = { openPodcast = it })
    }
}

@Composable
private fun SearchBox(placeholder: String, busy: Boolean, onSearch: (String) -> Unit) {
    var text by rememberSaveable { mutableStateOf("") }
    Row(verticalAlignment = Alignment.CenterVertically) {
        AppTextField(
            text, { text = it },
            placeholder = { Text(placeholder) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSearch(text) }),
            modifier = Modifier.weight(1f)
        )
        if (busy) CircularProgressIndicator(Modifier.padding(start = 12.dp).size(24.dp), strokeWidth = 2.dp)
        else IconButton(onClick = { onSearch(text) }, enabled = text.isNotBlank()) { Icon(Icons.Filled.Search, "Search") }
    }
}

@Composable
private fun Art(url: String?, fallback: androidx.compose.ui.graphics.vector.ImageVector) {
    Box(
        Modifier.size(48.dp).clip(RoundedCornerShape(8.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest),
        contentAlignment = Alignment.Center
    ) {
        Icon(fallback, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        if (!url.isNullOrBlank()) AsyncImage(model = url, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
    }
}

// ---------------- Radio ----------------

@Composable
private fun RadioView() {
    val library = ServiceLocator.audioLibrary
    val player = ServiceLocator.audioPlayer
    val state by library.state.collectAsState()
    val scope = rememberCoroutineScope()
    var results by remember { mutableStateOf<List<RadioStation>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    SearchBox("Search radio stations (name, city…)", busy) { q ->
        if (q.isBlank()) { results = null; return@SearchBox }
        busy = true; error = null
        scope.launch {
            runCatching { library.searchStations(q) }.onSuccess { results = it }.onFailure { error = "Search failed: ${it.message}" }
            busy = false
        }
    }
    error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
    val list = results
    LazyColumn(Modifier.fillMaxSize()) {
        if (list == null) {
            item { Text("Saved stations", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(vertical = 8.dp)) }
            if (state.stations.isEmpty()) item {
                Text("Search for a station and tap ☆ to keep it here (and on Home).", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            itemsIndexed(state.stations, key = { i, it -> "$i:${it.id}" }) { _, s -> StationRow(s, saved = true, onPlay = { player.playStation(s) }, onToggle = { library.toggleStation(s) }) }
        } else {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${list.size} stations", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                    TextButton(onClick = { results = null }) { Text("Saved stations") }
                }
            }
            itemsIndexed(list, key = { i, it -> "r$i:${it.id}" }) { _, s ->
                StationRow(s, saved = state.stations.any { it.id == s.id }, onPlay = { player.playStation(s) }, onToggle = { library.toggleStation(s) })
            }
        }
    }
}

@Composable
private fun StationRow(s: RadioStation, saved: Boolean, onPlay: () -> Unit, onToggle: () -> Unit) {
    ListItem(
        headlineContent = { Text(s.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = {
            Text(listOfNotNull(s.country, s.codec, s.bitrate.takeIf { it > 0 }?.let { "$it kbps" }).joinToString(" · "), maxLines = 1)
        },
        leadingContent = { Art(s.favicon, Icons.Filled.Radio) },
        trailingContent = {
            IconButton(onClick = onToggle) { Icon(if (saved) Icons.Filled.Star else Icons.Filled.StarBorder, if (saved) "Remove from saved" else "Save") }
        },
        modifier = Modifier.clickable(onClick = onPlay)
    )
    HorizontalDivider()
}

// ---------------- Podcasts ----------------

@Composable
private fun PodcastsView(onOpen: (Podcast) -> Unit) {
    val library = ServiceLocator.audioLibrary
    val state by library.state.collectAsState()
    val scope = rememberCoroutineScope()
    var results by remember { mutableStateOf<List<Podcast>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    SearchBox("Search podcasts, or paste a feed address", busy) { q ->
        if (q.isBlank()) { results = null; return@SearchBox }
        busy = true; error = null
        scope.launch {
            if (q.trim().startsWith("http", ignoreCase = true)) {
                // A feed address: follow it straight away.
                runCatching { library.fetchFeed(q.trim()).first }
                    .onSuccess { library.follow(it); results = null }
                    .onFailure { error = "Couldn't read that feed: ${it.message}" }
            } else {
                runCatching { library.searchPodcasts(q) }.onSuccess { results = it }.onFailure { error = "Search failed: ${it.message}" }
            }
            busy = false
        }
    }
    error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
    val list = results
    LazyColumn(Modifier.fillMaxSize()) {
        if (list == null) {
            item { Text("Your podcasts", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(vertical = 8.dp)) }
            if (state.podcasts.isEmpty()) item {
                Text("Search for a podcast (or paste its feed address) and follow it.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            itemsIndexed(state.podcasts, key = { i, it -> "$i:${it.feedUrl}" }) { _, p ->
                ListItem(
                    headlineContent = { Text(p.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    supportingContent = { p.author?.let { Text(it, maxLines = 1) } },
                    leadingContent = { Art(p.artwork, Icons.Filled.Podcasts) },
                    modifier = Modifier.clickable { onOpen(p) }
                )
                HorizontalDivider()
            }
        } else {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${list.size} podcasts", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                    TextButton(onClick = { results = null }) { Text("Your podcasts") }
                }
            }
            itemsIndexed(list, key = { i, it -> "s$i:${it.feedUrl}" }) { _, p ->
                val followed = state.podcasts.any { it.feedUrl == p.feedUrl }
                ListItem(
                    headlineContent = { Text(p.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    supportingContent = { p.author?.let { Text(it, maxLines = 1) } },
                    leadingContent = { Art(p.artwork, Icons.Filled.Podcasts) },
                    trailingContent = {
                        TextButton(onClick = { if (followed) library.unfollow(p.feedUrl) else library.follow(p) }) { Text(if (followed) "Following" else "Follow") }
                    },
                    modifier = Modifier.clickable { onOpen(p) }
                )
                HorizontalDivider()
            }
        }
    }
}

@Composable
private fun EpisodesView(podcast: Podcast, onBack: () -> Unit) {
    val library = ServiceLocator.audioLibrary
    val player = ServiceLocator.audioPlayer
    val state by library.state.collectAsState()
    var episodes by remember(podcast.feedUrl) { mutableStateOf<List<Episode>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(podcast.feedUrl) {
        runCatching { library.fetchFeed(podcast.feedUrl) }
            .onSuccess { (p, eps) ->
                episodes = eps
                // Keeps the followed copy's title/artwork up to date.
                if (library.isFollowed(podcast.feedUrl)) { library.unfollow(podcast.feedUrl); library.follow(p) }
            }
            .onFailure { error = "Couldn't load the episodes: ${it.message}" }
    }
    val followed = state.podcasts.any { it.feedUrl == podcast.feedUrl }
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 6.dp)) {
        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
        Art(podcast.artwork, Icons.Filled.Podcasts)
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            Text(podcast.title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            podcast.author?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        TextButton(onClick = { if (followed) library.unfollow(podcast.feedUrl) else library.follow(podcast) }) { Text(if (followed) "Unfollow" else "Follow") }
    }
    error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
    val list = episodes
    if (list == null && error == null) {
        Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        return
    }
    LazyColumn(Modifier.fillMaxSize()) {
        itemsIndexed(list.orEmpty(), key = { i, it -> "$i:${it.id}" }) { _, ep ->
            val progress = state.progress.firstOrNull { it.episode.id == ep.id }
            ListItem(
                headlineContent = { Text(ep.title, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                supportingContent = {
                    Column {
                        Text(
                            listOfNotNull(
                                ep.published.takeIf { it > 0 }?.let { DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(it)) },
                                ep.durationSec.takeIf { it > 0 }?.let { formatDuration(it) },
                                when {
                                    progress?.finished == true -> "Played"
                                    progress != null && progress.positionMs > 15_000 -> "${formatDuration((progress.durationMs - progress.positionMs).coerceAtLeast(0) / 1000)} left"
                                    else -> null
                                }
                            ).joinToString(" · ")
                        )
                        if (progress != null && !progress.finished && progress.durationMs > 0) {
                            LinearProgressIndicator(
                                progress = { (progress.positionMs.toFloat() / progress.durationMs).coerceIn(0f, 1f) },
                                modifier = Modifier.fillMaxWidth().padding(top = 4.dp).height(3.dp)
                            )
                        }
                    }
                },
                modifier = Modifier.clickable { player.playEpisode(ep) }
            )
            HorizontalDivider()
        }
    }
}

fun formatDuration(seconds: Long): String {
    val h = seconds / 3600
    val m = (seconds % 3600) / 60
    return if (h > 0) "$h h ${m} min" else "${m.coerceAtLeast(1)} min"
}
