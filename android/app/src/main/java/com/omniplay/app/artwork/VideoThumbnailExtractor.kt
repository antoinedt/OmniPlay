package com.omniplay.app.artwork

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaDataSource
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.util.Base64
import com.omniplay.app.model.NetworkShare
import com.omniplay.app.network.SmbContextFactory
import jcifs.smb.SmbFile
import jcifs.smb.SmbRandomAccessFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/**
 * Grabs a real frame from a video as its "artwork" — a far better fallback than any online
 * catalog for a home media library, where most files (camera footage, home videos) will never
 * have a match on iTunes. Works for local files and, through a [MediaDataSource] that reads the
 * file over SMB, for files on a share. Returns a small JPEG as a data: URL (no file written) that
 * Coil/AsyncImage loads like any other image.
 */
object VideoThumbnailExtractor {

    suspend fun extract(context: Context, uri: Uri, atSeconds: Double = 10.0): String? = withContext(Dispatchers.IO) {
        grab(atSeconds) { it.setDataSource(context, uri) }
    }

    /** A frame from a video on a share (only the parts the decoder needs are read). */
    suspend fun extractFromShare(share: NetworkShare, relPath: String, atSeconds: Double = 10.0): String? = withContext(Dispatchers.IO) {
        val file = SmbFile(SmbContextFactory.urlFor(share, relPath), SmbContextFactory.contextFor(share))
        val source = SmbMediaDataSource(SmbRandomAccessFile(file, "r"))
        try {
            grab(atSeconds) { it.setDataSource(source) }
        } finally {
            runCatching { source.close() }
        }
    }

    private fun grab(atSeconds: Double, open: (MediaMetadataRetriever) -> Unit): String? {
        val retriever = MediaMetadataRetriever()
        return try {
            open(retriever)
            val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
            if (durationMs == null || durationMs <= 0) return null
            // A bit into the clip avoids black/blank opening frames (10% in if the clip is shorter).
            val atUs = (atSeconds.coerceAtLeast(0.0) * 1_000_000).toLong()
            val frameTimeUs = if (atUs < durationMs * 1000L) atUs else (durationMs * 1000L * 0.1).toLong()
            // Small (poster-sized): a full-size frame as a data: URL would bloat the library cache.
            val bitmap: Bitmap = (
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    retriever.getScaledFrameAtTime(frameTimeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, MAX_SIDE, MAX_SIDE)
                } else {
                    retriever.getFrameAtTime(frameTimeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)?.let(::shrink)
                }
            ) ?: return null
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, 80, out)
            bitmap.recycle()
            "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } catch (e: Exception) {
            null
        } finally {
            runCatching { retriever.release() }
        }
    }

    private fun shrink(bitmap: Bitmap): Bitmap {
        val scale = MAX_SIDE.toFloat() / maxOf(bitmap.width, bitmap.height)
        if (scale >= 1f) return bitmap
        val small = Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt(), (bitmap.height * scale).toInt(), true)
        bitmap.recycle()
        return small
    }

    private const val MAX_SIDE = 480
}

/** Random-access reads of a file on a share, for MediaMetadataRetriever. */
private class SmbMediaDataSource(private val file: SmbRandomAccessFile) : MediaDataSource() {
    private val size = file.length()

    @Synchronized
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, length: Int): Int {
        if (position >= size) return -1
        file.seek(position)
        val n = file.read(buffer, offset, minOf(length.toLong(), size - position).toInt())
        return if (n <= 0) -1 else n
    }

    override fun getSize(): Long = size

    override fun close() {
        file.close()
    }
}
