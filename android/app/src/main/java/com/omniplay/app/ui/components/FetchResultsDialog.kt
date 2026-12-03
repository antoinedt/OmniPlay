package com.omniplay.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.omniplay.app.artwork.FetchCandidate
import com.omniplay.app.artwork.SearchGroup
import com.omniplay.app.ui.theme.Coral

/**
 * Fetch's results (from Edit info): each search that ran, with what it found; picking one fills
 * in the artwork, year (and, for a movie or song, the title). [groups] null = still searching.
 */
@Composable
fun FetchResultsDialog(groups: List<SearchGroup>?, onPick: (FetchCandidate) -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Fetch results") },
        text = {
            if (groups == null) {
                Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            } else if (groups.isEmpty()) {
                Text("No search applies to this file with the sources switched on.")
            } else {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    groups.forEach { g ->
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("${g.source} · ${g.query}", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            when {
                                g.error != null -> Text(g.error, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                                g.results.isEmpty() -> Text("Nothing found", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                else -> LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    items(g.results) { c -> CandidateCard(c) { onPick(c) } }
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun CandidateCard(c: FetchCandidate, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(8.dp)
    Column(
        Modifier.width(92.dp).onFocusChanged { focused = it.hasFocus }.clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(2f / 3f).clip(shape)
                .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                .border(if (focused) 3.dp else 0.dp, if (focused) Coral else Color.Transparent, shape)
        ) {
            if (c.artworkUrl != null) {
                AsyncImage(model = c.artworkUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
            } else {
                Text("No image", style = MaterialTheme.typography.labelSmall, modifier = Modifier.align(Alignment.Center))
            }
        }
        Text(c.title ?: c.source, style = MaterialTheme.typography.labelMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        c.year?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}
