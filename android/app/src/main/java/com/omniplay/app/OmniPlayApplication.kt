package com.omniplay.app

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import com.omniplay.app.di.ServiceLocator

class OmniPlayApplication : Application(), ImageLoaderFactory {
    override fun onCreate() {
        super.onCreate()
        com.omniplay.app.log.AppLog.init(this)
        ServiceLocator.init(this)
        // Picks unfinished downloads back up (and finishes saving any that were mid-save).
        ServiceLocator.transferManager.start()
        // Picks up downloads other devices send here (while the app is running).
        ServiceLocator.remoteManager.start()
    }

    /**
     * Artwork is kept on the device: each image is downloaded once into the app's artwork cache
     * and read from there afterwards, whatever the image server says about caching. An item's
     * artwork address changes whenever its artwork does (a new fetch or an edit), so a changed
     * poster is downloaded fresh; local files are keyed with their modified time too. The least
     * recently used images are dropped once the cache is full.
     */
    override fun newImageLoader(): ImageLoader = ImageLoader.Builder(this)
        .memoryCache { MemoryCache.Builder(this).maxSizePercent(0.20).build() }
        .diskCache {
            DiskCache.Builder()
                .directory(cacheDir.resolve("artwork"))
                .maxSizeBytes(400L * 1024 * 1024)
                .build()
        }
        .respectCacheHeaders(false)
        // Frames grabbed from videos are stored as data: URLs.
        .components {
            add(com.omniplay.app.artwork.DataUriFetcher.Factory())
            // Pictures on a share (Home's Images row, the image viewer).
            add(com.omniplay.app.artwork.SmbImageFetcher.Factory())
            add(com.omniplay.app.artwork.SmbImageFetcher.Key())
        }
        .crossfade(true)
        .build()
}
