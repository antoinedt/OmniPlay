package com.omniplay.app.games

import android.content.Context
import android.net.Uri
import com.omniplay.app.di.ServiceLocator
import com.omniplay.app.model.MediaItem
import com.omniplay.app.model.MediaSourceType
import com.omniplay.app.model.NES_EXTENSIONS
import com.omniplay.app.model.SNES_EXTENSIONS
import com.omniplay.app.network.SmbContextFactory
import jcifs.smb.SmbFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.zip.ZipInputStream

/** A console the Games section plays, and the libretro emulator (core) bundled for it. */
enum class GameSystem(val label: String, val core: String, val thumbnails: String) {
    NES("NES", "fceumm", "Nintendo - Nintendo Entertainment System"),
    SNES("Super Nintendo", "snes9x", "Nintendo - Super Nintendo Entertainment System");

    /** The emulator library, as packaged in the APK. */
    fun coreFile(context: Context) = File(context.applicationInfo.nativeLibraryDir, "lib${core}_libretro_android.so")

    companion object {
        fun forExtension(extension: String): GameSystem? = when (extension.lowercase()) {
            in NES_EXTENSIONS -> NES
            in SNES_EXTENSIONS -> SNES
            else -> null
        }

        /** The console a library item is for: its extension, or for a .zip its folder's name. */
        fun guess(item: MediaItem): GameSystem? = forExtension(item.extension) ?: run {
            val folder = item.folderPath.lowercase()
            when {
                Regex("snes|super ?(nintendo|famicom)|sfc").containsMatchIn(folder) -> SNES
                Regex("(^|[^s])nes|famicom").containsMatchIn(folder) -> NES
                else -> null
            }
        }
    }
}

/** A game file read into memory (a .zip already unpacked), ready for the emulator. */
class LoadedGame(val system: GameSystem, val bytes: ByteArray, val fileName: String)

object Games {
    /** The game's name without the file extension ("Super Mario Bros. (World)"). */
    fun title(item: MediaItem): String = item.title ?: item.name.substringBeforeLast('.')

    /**
     * Box art from libretro's free thumbnail collection, matched by name: the file's own name first
     * (game sets usually use the same names), then with the usual region added.
     */
    fun boxArtUrls(item: MediaItem): List<String> {
        val system = GameSystem.guess(item) ?: return emptyList()
        val stem = item.name.substringBeforeLast('.')
        // The collection replaces these characters with "_" in file names.
        val clean = stem.replace(Regex("[&*/:`<>?\\\\|\"]"), "_")
        val base = clean.replace(Regex("\\s*[\\[(].*$"), "").trim()
        val names = linkedSetOf(clean, "$base (USA)", "$base (World)", "$base (Europe)", "$base (Japan)", "$base (USA, Europe)")
        return names.map { name ->
            "https://thumbnails.libretro.com/" + enc(system.thumbnails) + "/Named_Boxarts/" + enc(name) + ".png"
        }
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    /** Reads the game (from this device or a share) and unpacks it if it's zipped. */
    suspend fun load(context: Context, item: MediaItem): LoadedGame = withContext(Dispatchers.IO) {
        val raw = if (item.sourceType == MediaSourceType.NETWORK) {
            val share = ServiceLocator.settingsRepository.shareById(item.shareId ?: "")
                ?: error("The network share for this game is no longer set up.")
            val url = SmbContextFactory.urlFor(share, item.path.removePrefix("smb://${share.id}/"))
            SmbFile(url, SmbContextFactory.contextFor(share)).openInputStream().use { it.readBytes() }
        } else {
            context.contentResolver.openInputStream(Uri.parse(item.path))?.use { it.readBytes() }
                ?: error("Couldn't open ${item.name}.")
        }
        GameSystem.forExtension(item.extension)?.let { return@withContext LoadedGame(it, raw, item.name) }
        if (item.extension.lowercase() == "zip") {
            ZipInputStream(raw.inputStream()).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    if (entry.isDirectory) continue
                    val system = GameSystem.forExtension(entry.name.substringAfterLast('.', ""))
                    if (system != null) return@withContext LoadedGame(system, zip.readBytes(), entry.name.substringAfterLast('/'))
                }
            }
            error("No NES or Super Nintendo game in ${item.name}.")
        }
        error("${item.name} isn't a game this app can play (NES or Super Nintendo, possibly zipped).")
    }

    // ---- Saves, resume points, last played, picture look ----

    private fun key(item: MediaItem): String =
        MessageDigest.getInstance("SHA-1").digest(item.id.toByteArray()).joinToString("") { "%02x".format(it) }.take(24)

    private fun dir(context: Context, name: String) = File(context.filesDir, "games/$name").apply { mkdirs() }

    /** The game's own battery save (what it saves itself, like a Zelda save file). */
    fun sramFile(context: Context, item: MediaItem) = File(dir(context, "saves"), key(item) + ".srm")
    /** The save state made from the menu. */
    fun stateFile(context: Context, item: MediaItem) = File(dir(context, "states"), key(item) + ".state")
    /** Where you left off (saved when leaving the game, picked up next time). */
    fun resumeFile(context: Context, item: MediaItem) = File(dir(context, "states"), key(item) + ".resume")
    fun systemDir(context: Context) = dir(context, "system")
    fun savesDir(context: Context) = dir(context, "saves")

    private fun prefs(context: Context) = context.getSharedPreferences("games", Context.MODE_PRIVATE)

    fun markPlayed(context: Context, item: MediaItem) {
        prefs(context).edit().putLong("played:" + item.id, System.currentTimeMillis()).apply()
    }

    fun lastPlayed(context: Context, item: MediaItem): Long = prefs(context).getLong("played:" + item.id, 0L)

    enum class Look(val label: String) { ORIGINAL("Original"), CRT("Old CRT TV"), LCD("Handheld LCD"), SHARP("Sharp pixels"), SMOOTH("Smooth") }

    fun look(context: Context): Look =
        Look.entries.firstOrNull { it.name == prefs(context).getString("look", null) } ?: Look.ORIGINAL

    fun setLook(context: Context, look: Look) {
        prefs(context).edit().putString("look", look.name).apply()
    }

    /** The game picked to play (handed to [GameActivity]; one at a time). */
    @Volatile var pending: MediaItem? = null

    fun launch(context: Context, item: MediaItem) {
        pending = item
        context.startActivity(android.content.Intent(context, GameActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
