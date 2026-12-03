package com.omniplay.app.ui.components

import kotlinx.coroutines.launch
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.height
import androidx.compose.ui.draw.clip
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.omniplay.app.model.MediaItem

/**
 * Lets the user correct title/year (auto-fetched values are only a best-effort guess), assign
 * free-form tags, new or picked from [allTags] — the full set already used elsewhere in the
 * library, so tagging stays consistent instead of accumulating near-duplicate spellings — and
 * pick a replacement cover image via [onPickImage] (the Android photo picker), e.g. when "Fetch
 * artwork & info" found nothing and the item has no artwork at all.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MediaDetailsDialog(
    item: MediaItem,
    allTags: List<String>,
    onPickImage: ((onPicked: (String) -> Unit) -> Unit)? = null,
    onDismiss: () -> Unit,
    onSave: (title: String, year: String, tags: List<String>, artworkUrl: String?, season: Int?, episode: Int?) -> Unit,
    /** Saves like [onSave] but the dialog stays open. */
    onApply: ((title: String, year: String, tags: List<String>, artworkUrl: String?, season: Int?, episode: Int?) -> Unit)? = null,
    onClear: () -> Unit,
    /** Set = Fetch is offered: searches by what's typed here and lists every result to pick from. */
    onFetchInfo: ((title: String, year: String, season: Int?, episode: Int?, sources: com.omniplay.app.model.FetchSources) -> Unit)? = null
) {
    var title by remember(item.id) { mutableStateOf(item.title ?: "") }
    var year by remember(item.id) { mutableStateOf(item.year ?: "") }
    var tags by remember(item.id) { mutableStateOf(item.tags) }
    var tagInput by remember(item.id) { mutableStateOf("") }
    var artworkUrl by remember(item.id) { mutableStateOf(item.artworkUrl) }
    // Season and episode: both set = an episode of a show (the title is the show's name).
    var season by remember(item.id) { mutableStateOf(item.season?.toString() ?: "") }
    var episode by remember(item.id) { mutableStateOf(item.episode?.toString() ?: "") }
    val seasonNo = season.trim().toIntOrNull()
    val episodeNo = episode.trim().toIntOrNull()
    // The Fetch options popup (which sources) shown before fetching.
    var askingFetch by remember { mutableStateOf(false) }
    // Fetch's results: every search's hits, picked from (null while searching; shown when set).
    var results by remember { mutableStateOf<List<com.omniplay.app.artwork.SearchGroup>?>(null) }
    var showingResults by remember { mutableStateOf(false) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    var searchJob by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    if (askingFetch && onFetchInfo != null) {
        FetchOptionsDialog(
            onDismiss = { askingFetch = false },
            onStart = { o ->
                askingFetch = false
                results = null
                showingResults = true
                val t = title; val y = year; val sn = seasonNo; val en = episodeNo
                searchJob?.cancel()
                searchJob = scope.launch {
                    val settings = com.omniplay.app.di.ServiceLocator.settingsRepository.current()
                    val share = item.shareId?.let { id -> settings.networkShares.find { it.id == id } }
                    results = runCatching {
                        com.omniplay.app.di.ServiceLocator.artworkFetcher.searchCandidates(
                            item, t, y, sn, en, settings.tmdbApiKey, share, o.sources
                        )
                    }.getOrElse { listOf(com.omniplay.app.artwork.SearchGroup("Fetch", "", emptyList(), it.message ?: "failed")) }
                }
            }
        )
    }
    if (showingResults) {
        FetchResultsDialog(
            groups = results,
            onPick = { c ->
                // Fills the fields; Apply or Save keeps it.
                c.artworkUrl?.let { artworkUrl = it }
                c.year?.let { year = it }
                if (seasonNo == null || episodeNo == null) c.title?.let { title = it }
                showingResults = false
            },
            onDismiss = { searchJob?.cancel(); showingResults = false }
        )
    }
    // What was last saved (by opening or Apply): Apply is only offered when the fields differ.
    var applied by remember(item.id) {
        mutableStateOf(listOf(item.title ?: "", item.year ?: "", item.tags, item.artworkUrl, item.season, item.episode))
    }

    fun addTag(raw: String) {
        val tag = raw.trim()
        if (tag.isNotEmpty() && tag !in tags) tags = tags + tag
        tagInput = ""
    }

    val suggestions = allTags.filter { it !in tags }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit info") },
        text = {
            // Scrolls when it doesn't fit (with the keyboard up, the tag field stays reachable).
            Column(
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.verticalScroll(androidx.compose.foundation.rememberScrollState())
            ) {
                if (!item.infoFetched) {
                    Text(
                        "No info fetched yet — run \"Fetch\" or fill this in yourself.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else if (artworkUrl == null) {
                    Text(
                        "No artwork found online — add it yourself below.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                if (artworkUrl != null) {
                    AsyncImage(
                        model = artworkUrl,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.align(Alignment.CenterHorizontally).height(120.dp)
                            .aspectRatio(1.5f, matchHeightConstraintsFirst = true)
                            .clip(androidx.compose.foundation.shape.RoundedCornerShape(8.dp))
                    )
                }
                androidx.compose.foundation.layout.Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (onPickImage != null) {
                        OutlinedButton(onClick = { onPickImage { picked -> artworkUrl = picked } }) {
                            Text("Choose image…")
                        }
                    }
                    if (onFetchInfo != null) {
                        OutlinedButton(onClick = { askingFetch = true }) { Text("Fetch") }
                    }
                }
                AppTextField(
                    title, { title = it },
                    label = { Text("Title") }, singleLine = true, modifier = Modifier.fillMaxWidth()
                )
                AppTextField(
                    year, { year = it },
                    label = { Text("Year") }, singleLine = true, modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AppTextField(
                        season, { v -> season = v.filter(Char::isDigit).take(3) },
                        label = { Text("Season") }, singleLine = true, modifier = Modifier.weight(1f),
                        keyboardOptions = KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
                    )
                    AppTextField(
                        episode, { v -> episode = v.filter(Char::isDigit).take(4) },
                        label = { Text("Episode") }, singleLine = true, modifier = Modifier.weight(1f),
                        keyboardOptions = KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number)
                    )
                }
                if (tags.isNotEmpty()) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(tags) { tag ->
                            AssistChip(onClick = { tags = tags - tag }, label = { Text("$tag ✕") })
                        }
                    }
                }
                AppTextField(
                    tagInput, { tagInput = it },
                    label = { Text("Add tag") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { addTag(tagInput) })
                )
                if (suggestions.isNotEmpty()) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(suggestions) { tag ->
                            AssistChip(onClick = { addTag(tag) }, label = { Text(tag) })
                        }
                    }
                }
            }
        },
        confirmButton = {
            androidx.compose.foundation.layout.Row {
                if (onApply != null) {
                    // Greyed out until something changed since opening (or the last Apply).
                    val current = listOf(title, year, tags, artworkUrl, seasonNo, episodeNo)
                    TextButton(
                        onClick = {
                            onApply(title, year, tags, artworkUrl, seasonNo, episodeNo)
                            applied = current
                        },
                        enabled = current != applied
                    ) { Text("Apply") }
                }
                TextButton(onClick = { onSave(title, year, tags, artworkUrl, seasonNo, episodeNo) }) { Text("Save") }
            }
        },
        dismissButton = {
            Row {
                // Back to an automatic title: Save/Apply, and the next Fetch names it again.
                TextButton(onClick = { title = "" }, enabled = title.isNotEmpty()) { Text("Reset title") }
                TextButton(onClick = onClear) { Text("Clear info") }
                TextButton(onClick = onDismiss) { Text("Cancel") }
            }
        }
    )
}
