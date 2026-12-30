package com.mysoul.companion.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val BgDark = Color(0xFF0B0E14)
val PanelDark = Color(0xFF131823)
val PanelAlt = Color(0xFF1A2130)
val BorderDark = Color(0xFF273043)
val AccentBlue = Color(0xFF4F8CFF)
val StatusGreen = Color(0xFF22C55E)
val StatusRed = Color(0xFFEF4444)
val StatusAmber = Color(0xFFF59E0B)
val TextPrimary = Color(0xFFE6EDF3)
val TextMuted = Color(0xFF8B98AD)

private val MySoulScheme = darkColorScheme(
    primary = AccentBlue,
    onPrimary = Color.White,
    background = BgDark,
    onBackground = TextPrimary,
    surface = PanelDark,
    onSurface = TextPrimary,
    surfaceVariant = PanelAlt,
    onSurfaceVariant = TextMuted,
    error = StatusRed,
    outline = BorderDark,
)

@Composable
fun MySoulTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = MySoulScheme,
        content = content,
    )
}
