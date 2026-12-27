package com.omniplay.app.playback

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import androidx.media3.common.MediaItem.SubtitleConfiguration
import androidx.media3.common.MimeTypes
import com.omniplay.app.log.AppLog
import com.omniplay.app.model.LocalFolder
import com.omniplay.app.model.MediaItem
import com.omniplay.app.model.MediaKind
import com.omniplay.app.model.MediaSourceType
import com.omniplay.app.model.NetworkShare
import com.omniplay.app.network.SmbContextFactory
import jcifs.smb.SmbFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Finds the subtitle files that go with a video — next to it, or in a subfolder such as "Subs/"
 * (see [SubtitleMatch] for the rules) — on a share or in a local folder picked in Settings, and
 * hands them to ExoPlayer as side-loaded tracks. Each file is copied to the app's cache as UTF-8
 * first: many .srt files are Windows-1252, which ExoPlayer would show with broken accents.
 * Videos from the device-wide media scan have no folder the app can list, so none there.
 */
object SubtitleFinder {

    suspend fun find(context: Context, item: MediaItem, share: NetworkShare?, folder: LocalFolder?): List<SubtitleConfiguration> =
        withContext(Dispatchers.IO) {
            if (item.kind != MediaKind.VIDEO) return@withContext emptyList()
            runCatching {
                val source = sourceOf(context, item, share, folder) ?: return@runCatching emptyList()
                val found = SubtitleMatch.find(item.name, source.list)
                if (found.isEmpty()) return@runCatching emptyList()
                val dir = File(context.cacheDir, "subtitles").apply {
                    deleteRecursively() // the previous video's
                    mkdirs()
                }
                found.mapIndexedNotNull { i, f ->
                    runCatching {
                        val bytes = source.read(f.relPath) ?: return@runCatching null
                        if (bytes.size > SubtitleMatch.MAX_BYTES) return@runCatching null
                        val file = File(dir, "$i.${f.extension}")
                        file.writeText(SubtitleMatch.decode(bytes), Charsets.UTF_8)
                        SubtitleConfiguration.Builder(Uri.fromFile(file))
                            .setMimeType(mimeTypeOf(f.extension))
                            .setLanguage(f.language.ifEmpty { null })
                            .setLabel(f.label)
                            .setId(idOf(f))
                            .build()
                    }.onFailure { AppLog.log("subtitles", "${item.name}: couldn't read ${f.relPath}: ${it.message}") }.getOrNull()
                }.also { subs ->
                    AppLog.log("subtitles", "${item.name}: ${found.joinToString { "${it.label} (${it.relPath})" }}${if (subs.size < found.size) " — ${found.size - subs.size} unreadable" else ""}")
                }
            }.onFailure { AppLog.log("subtitles", "${item.name}: ${it.message}") }.getOrDefault(emptyList())
        }

    /** The same subtitle files, only listed (nothing is copied): what the movie screen offers. */
    suspend fun list(context: Context, item: MediaItem, share: NetworkShare?, folder: LocalFolder?): List<TrackOption> =
        withContext(Dispatchers.IO) {
            runCatching { sourceOf(context, item, share, folder)?.let { SubtitleMatch.find(item.name, it.list) } }
                .onFailure { AppLog.log("subtitles", "${item.name}: ${it.message}") }.getOrNull().orEmpty()
                .map { TrackOption(idOf(it), it.label, it.language.ifEmpty { null }, isForced = it.label.contains("forced", ignoreCase = true)) }
        }

    private fun idOf(file: SubtitleMatch.Found) = "external:${file.relPath}"

    private fun sourceOf(context: Context, item: MediaItem, share: NetworkShare?, folder: LocalFolder?): Source? = when {
        item.sourceType == MediaSourceType.NETWORK && share != null -> smbSource(share, item)
        item.sourceType == MediaSourceType.LOCAL && folder != null -> treeSource(context, folder, item)
        else -> null
    }

    private fun mimeTypeOf(extension: String): String = when (extension) {
        "vtt" -> MimeTypes.TEXT_VTT
        "ass", "ssa" -> MimeTypes.TEXT_SSA
        else -> MimeTypes.APPLICATION_SUBRIP
    }

    private class Source(
        /** Lists a folder relative to the video's folder ("" = that folder). */
        val list: (String) -> List<SubtitleMatch.Entry>?,
        /** A file's bytes, by its path relative to the video's folder. */
        val read: (String) -> ByteArray?
    )

    private fun smbSource(share: NetworkShare, item: MediaItem): Source {
        val context = SmbContextFactory.contextFor(share)
        val root = SmbFile(SmbContextFactory.rootUrl(share), context)
        val relPath = item.path.removePrefix("smb://${share.id}/")
        val videoDir = relPath.substringBeforeLast('/', "")
        fun path(rel: String) = listOf(videoDir, rel).filter { it.isNotEmpty() }.joinToString("/")
        return Source(
            list = { rel ->
                val dir = path(rel)
                runCatching {
                    (if (dir.isEmpty()) root else SmbFile(root, "$dir/")).listFiles().map { f ->
                        val isDir = runCatching { f.isDirectory }.getOrDefault(false)
                        SubtitleMatch.Entry(f.name.trimEnd('/'), isDir, if (isDir) null else runCatching { f.length() }.getOrNull())
                    }
                }.getOrNull()
            },
            read = { rel -> SmbFile(root, path(rel)).inputStream.use { it.readBytes() } }
        )
    }

    private class Child(val documentId: String, val name: String, val isDirectory: Boolean, val size: Long?)

    /** A local folder picked in Settings (a document tree): the video's folder is found by name from the top. */
    private fun treeSource(context: Context, folder: LocalFolder, item: MediaItem): Source? {
        val treeUri = Uri.parse(folder.treeUri)
        val resolver = context.contentResolver
        val listings = HashMap<String, List<Child>?>()
        fun children(documentId: String): List<Child>? = listings.getOrPut(documentId) {
            runCatching {
                val uri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, documentId)
                val projection = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE)
                resolver.query(uri, projection, null, null, null)?.use { c ->
                    buildList {
                        while (c.moveToNext()) {
                            val id = c.getString(0)
                            val name = c.getString(1)
                            if (id != null && name != null) {
                                add(Child(id, name, c.getString(2) == Document.MIME_TYPE_DIR, if (c.isNull(3)) null else c.getLong(3)))
                            }
                        }
                    }
                }
            }.getOrNull()
        }
        /** The document id at [rel] (folder names separated by "/") below [from]. */
        fun resolve(from: String, rel: String): String? {
            var id = from
            for (part in rel.split('/').filter { it.isNotEmpty() }) {
                id = children(id)?.firstOrNull { it.isDirectory && it.name == part }?.documentId ?: return null
            }
            return id
        }
        val rootId = runCatching { DocumentsContract.getTreeDocumentId(treeUri) }.getOrNull() ?: return null
        val videoDirId = resolve(rootId, item.folderPath) ?: return null
        return Source(
            list = { rel ->
                resolve(videoDirId, rel)?.let { id -> children(id)?.map { SubtitleMatch.Entry(it.name, it.isDirectory, it.size) } }
            },
            read = { rel ->
                val dirId = resolve(videoDirId, rel.substringBeforeLast('/', ""))
                val name = rel.substringAfterLast('/')
                val doc = dirId?.let { id -> children(id)?.firstOrNull { !it.isDirectory && it.name == name } }
                doc?.let { d ->
                    resolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(treeUri, d.documentId))?.use { it.readBytes() }
                }
            }
        )
    }

    /** The subtitle preference: "off", or the language picked last time. */
    fun preferredLanguage(context: Context): String? =
        context.getSharedPreferences("player", Context.MODE_PRIVATE).getString(PREF_KEY, null)

    fun savePreferredLanguage(context: Context, language: String?) {
        context.getSharedPreferences("player", Context.MODE_PRIVATE).edit().putString(PREF_KEY, language ?: "off").apply()
    }

    private const val PREF_KEY = "subtitleLanguage"
}
