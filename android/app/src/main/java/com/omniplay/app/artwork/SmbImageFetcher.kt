package com.omniplay.app.artwork

import android.net.Uri
import coil.ImageLoader
import coil.decode.DataSource
import coil.decode.ImageSource
import coil.fetch.FetchResult
import coil.fetch.Fetcher
import coil.fetch.SourceResult
import coil.key.Keyer
import coil.request.Options
import com.omniplay.app.model.MediaItem
import com.omniplay.app.model.MediaKind
import com.omniplay.app.model.MediaSourceType
import com.omniplay.app.model.NetworkShare
import com.omniplay.app.network.SmbContextFactory
import jcifs.smb.SmbFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okio.buffer
import okio.source

/** A picture on a share, for the image loader (read over SMB, scaled down to what's shown). */
data class SmbImage(val share: NetworkShare, val relPath: String)

/** What to load to show a picture file itself: its content:// address, or the file on its share. */
fun imageModel(item: MediaItem, shares: List<NetworkShare>): Any? {
    if (item.kind != MediaKind.IMAGE) return null
    if (item.sourceType == MediaSourceType.LOCAL) return Uri.parse(item.path)
    val share = shares.firstOrNull { it.id == item.shareId } ?: return null
    return SmbImage(share, item.path.removePrefix("smb://${share.id}/"))
}

class SmbImageFetcher(private val image: SmbImage, private val options: Options) : Fetcher {
    override suspend fun fetch(): FetchResult = withContext(Dispatchers.IO) {
        val file = SmbFile(SmbContextFactory.urlFor(image.share, image.relPath), SmbContextFactory.contextFor(image.share))
        SourceResult(
            source = ImageSource(file.inputStream.source().buffer(), options.context),
            mimeType = null,
            dataSource = DataSource.NETWORK
        )
    }

    class Factory : Fetcher.Factory<SmbImage> {
        override fun create(data: SmbImage, options: Options, imageLoader: ImageLoader): Fetcher = SmbImageFetcher(data, options)
    }

    /** Lets shown pictures stay in the memory cache. */
    class Key : Keyer<SmbImage> {
        override fun key(data: SmbImage, options: Options): String = "smb://${data.share.id}/${data.relPath}"
    }
}
