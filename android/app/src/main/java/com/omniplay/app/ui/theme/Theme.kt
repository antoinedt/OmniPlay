package com.omniplay.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** Dark-only Cinema theme, matching the desktop app. */
private val DarkColors = darkColorScheme(
    primary = Coral,
    onPrimary = Color.White,
    primaryContainer = Color(0xFF3A1A18),
    onPrimaryContainer = Color(0xFFFFDAD6),
    secondary = AccentBlue,
    // Selected menu entries, chips and rail items: a coral tint, not Material's default lavender.
    secondaryContainer = Color(0xFF34191A),
    onSecondaryContainer = Color(0xFFFF8A80),
    background = BackgroundDark,
    onBackground = TextPrimary,
    surface = BackgroundDark,
    onSurface = TextPrimary,
    surfaceVariant = SurfaceVariantDark,
    onSurfaceVariant = TextDim,
    surfaceContainer = SurfaceDark,
    surfaceContainerLow = Color(0xFF10131A),
    surfaceContainerHigh = SurfaceVariantDark,
    outline = Color(0xFF2E3445),
    error = DangerRed
)

@Composable
fun OmniPlayTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = DarkColors, content = content)
}
