package com.omniplay.app.ui.components

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedTextField
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.omniplay.app.model.FetchSources

/** What a Fetch was started with (from its options popup). */
data class FetchOptions(val sources: FetchSources, val force: Boolean, val includeSubfolders: Boolean)

/** The lookup sources' order and switches (Settings → Artwork and info, and Fetch's popup). */
object FetchPrefs {
    private fun prefs(context: Context) = context.getSharedPreferences("fetch_options", Context.MODE_PRIVATE)

    fun sources(context: Context): FetchSources {
        val p = prefs(context)
        val order = p.getString("order", null)?.split(',')?.filter { it in FetchSources.DEFAULT_ORDER }.orEmpty()
        return FetchSources(
            itunes = p.getBoolean("itunes", true),
            tmdb = p.getBoolean("tmdb", true),
            musicbrainz = p.getBoolean("musicbrainz", true),
            frame = p.getBoolean("frame", true),
            frameAt = p.getFloat("frame_at", FetchSources.DEFAULT_FRAME_AT.toFloat()).toDouble(),
            order = (order + FetchSources.DEFAULT_ORDER).distinct()
        )
    }

    fun saveSources(context: Context, s: FetchSources) {
        prefs(context).edit().putBoolean("itunes", s.itunes).putBoolean("tmdb", s.tmdb).putBoolean("musicbrainz", s.musicbrainz)
            .putBoolean("frame", s.frame).putFloat("frame_at", s.frameAt.toFloat()).putString("order", s.order.joinToString(",")).apply()
    }

    fun toggled(s: FetchSources, key: String, on: Boolean): FetchSources = when (key) {
        "itunes" -> s.copy(itunes = on)
        "tmdb" -> s.copy(tmdb = on)
        "musicbrainz" -> s.copy(musicbrainz = on)
        "frame" -> s.copy(frame = on)
        else -> s
    }
}

/**
 * Asked before every Fetch: which lookups to use (in the order set in Settings), and (where it
 * applies) Force and Include subfolders. The last choice is remembered.
 */
@Composable
fun FetchOptionsDialog(
    showForce: Boolean = false,
    showSubfolders: Boolean = false,
    onStart: (FetchOptions) -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val prefs = context.getSharedPreferences("fetch_options", Context.MODE_PRIVATE)
    var sources by remember { mutableStateOf(FetchPrefs.sources(context)) }
    var force by remember { mutableStateOf(prefs.getBoolean("force", false)) }
    var subfolders by remember { mutableStateOf(prefs.getBoolean("subfolders", true)) }
    // Frame's time (seconds), as typed; prefilled with the last one used (10 by default).
    var frameAt by remember { mutableStateOf(sources.frameAt.let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }) }
    val frameSeconds = frameAt.replace(',', '.').toDoubleOrNull()?.takeIf { it >= 0 }

    @Composable
    fun Option(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = checked, onCheckedChange = onChange)
            Text(label)
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Fetch") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                sources.order.forEach { key ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Option(FetchSources.LABELS[key] ?: key, sources.enabled(key)) { sources = FetchPrefs.toggled(sources, key, it) }
                        if (key == "frame") {
                            Spacer(Modifier.width(12.dp))
                            OutlinedTextField(
                                value = frameAt,
                                onValueChange = { frameAt = it },
                                enabled = sources.frame,
                                singleLine = true,
                                isError = frameSeconds == null,
                                suffix = { Text("s") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                                modifier = Modifier.width(96.dp)
                            )
                        }
                    }
                }
                if (showForce || showSubfolders) HorizontalDivider()
                if (showSubfolders) Option("Include subfolders", subfolders) { subfolders = it }
                if (showForce) Option("Force", force) { force = it }
            }
        },
        confirmButton = {
            TextButton(
                enabled = sources.ordered().isNotEmpty() && (!sources.frame || frameSeconds != null),
                onClick = {
                    val chosen = sources.copy(frameAt = frameSeconds ?: FetchSources.DEFAULT_FRAME_AT)
                    FetchPrefs.saveSources(context, chosen)
                    prefs.edit().putBoolean("force", force).putBoolean("subfolders", subfolders).apply()
                    onStart(FetchOptions(chosen, force, subfolders))
                }
            ) { Text("Fetch") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}
