package com.omniplay.app.artwork

import android.net.Uri
import android.util.Base64
import coil.ImageLoader
import coil.decode.DataSource
import coil.decode.ImageSource
import coil.fetch.FetchResult
import coil.fetch.Fetcher
import coil.fetch.SourceResult
import coil.request.Options
import okio.Buffer

/**
 * Shows "data:image/jpeg;base64,…" artwork — what a frame grabbed from a video is stored as (on
 * this device or another, through the shared info file). The image loader doesn't read those on
 * its own, so frames were found but never shown.
 */
class DataUriFetcher(private val uri: String, private val options: Options) : Fetcher {
    override suspend fun fetch(): FetchResult {
        val comma = uri.indexOf(',')
        val header = uri.substring(5, comma.coerceAtLeast(5)) // "image/jpeg;base64"
        val payload = uri.substring(comma + 1)
        val bytes = if (header.endsWith(";base64")) Base64.decode(payload, Base64.DEFAULT) else Uri.decode(payload).toByteArray()
        return SourceResult(
            source = ImageSource(Buffer().write(bytes), options.context),
            mimeType = header.substringBefore(';').ifEmpty { null },
            dataSource = DataSource.MEMORY
        )
    }

    class Factory : Fetcher.Factory<Uri> {
        override fun create(data: Uri, options: Options, imageLoader: ImageLoader): Fetcher? =
            if (data.scheme == "data") DataUriFetcher(data.toString(), options) else null
    }
}
