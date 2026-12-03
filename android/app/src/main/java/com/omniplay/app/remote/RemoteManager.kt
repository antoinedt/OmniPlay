package com.omniplay.app.remote

import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import com.omniplay.app.data.SettingsRepository
import com.omniplay.app.model.AppSettings
import com.omniplay.app.torrent.TorrentEngine
import com.omniplay.app.transfer.Notifications
import com.omniplay.app.transfer.TransferManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * "Send to another device", Android side: while the app is running it checks the mailbox share
 * every few seconds — starts downloads other devices sent here, and passes on their replies to
 * downloads sent from here — and says "I'm here" once a minute so other devices list it.
 */
class RemoteManager(
    private val context: Context,
    private val settingsRepo: SettingsRepository,
    private val transfers: TransferManager
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()
    private var started = false

    /** "Started X on TV", "Started X, sent from Phone" — shown as a snackbar. */
    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val events: SharedFlow<String> = _events.asSharedFlow()

    private val platform: String by lazy {
        val tv = context.getSystemService(UiModeManager::class.java)?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        if (tv) "android-tv" else "android"
    }

    fun start() {
        if (started) return
        started = true
        scope.launch {
            settingsRepo.ensureDeviceId()
            while (true) {
                runCatching { tick() }
                delay(POLL_MS)
            }
        }
    }

    /** Call after changing the name or the shares, so other devices see the change right away. */
    fun refreshNow() {
        lastHeartbeat.clear()
        retryAt.clear()
        scope.launch { runCatching { tick() } }
    }

    // Per share: when "I'm here" was last written, and the last failure (logged once, not every 8 s).
    private val lastHeartbeat = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private val lastError = java.util.concurrent.ConcurrentHashMap<String, String>()
    // A share that couldn't be reached (away from home, PC off) is tried again only 5 min later.
    private val retryAt = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /** Every share in the library is a mailbox: checked for jobs sent here, and "I'm here" written to it. */
    private suspend fun tick() = lock.withLock {
        val settings = settingsRepo.current()
        for (share in settings.networkShares) {
            if (System.currentTimeMillis() < (retryAt[share.id] ?: 0L)) continue
            val error = runCatching {
                withQueue(share, settings) { queue ->
                    if (System.currentTimeMillis() - (lastHeartbeat[share.id] ?: 0L) > HEARTBEAT_MS) {
                        queue.heartbeat()
                        lastHeartbeat[share.id] = System.currentTimeMillis()
                    }
                    queue.poll()
                }
            }.exceptionOrNull()?.let { com.omniplay.app.network.causeChain(it) }
            if (error != null) retryAt[share.id] = System.currentTimeMillis() + RETRY_UNREACHABLE_MS else retryAt.remove(share.id)
            if (error != lastError[share.id]) {
                if (error != null || lastError.containsKey(share.id)) {
                    com.omniplay.app.log.AppLog.log("send-to", if (error != null) "checking the mailbox on ${share.label} failed: $error" else "mailbox on ${share.label} reachable again")
                }
                if (error != null) lastError[share.id] = error else lastError.remove(share.id)
            }
        }
    }

    /** Other devices found on any of the shares (each once, with the share it was last seen on). */
    suspend fun devices(): List<RemoteDevice> = withContext(Dispatchers.IO) {
        val settings = settingsRepo.current()
        settings.networkShares.flatMap { share ->
            runCatching { withQueue(share, settings) { q -> q.devices().map { it.copy(via = share.id, viaLabel = share.label) } } }.getOrDefault(emptyList())
        }.groupBy { it.id }.values.map { copies -> copies.maxBy { it.lastSeen } }.sortedByDescending { it.lastSeen }
    }

    /**
     * Fetches a .torrent link here first (this device may have access to the site the other one
     * doesn't), then puts it in the other device's inbox on the share it was found on. Returns
     * the name it was sent as.
     */
    suspend fun send(device: RemoteDevice, source: String, title: String?): String = withContext(Dispatchers.IO) {
        val settings = settingsRepo.current()
        val share = settings.networkShares.find { it.id == device.via } ?: throw IllegalStateException(NOT_SET_UP)
        val resolved = TorrentEngine.resolveSource(source)
        val magnet = resolved as? String
        val name = title?.takeIf { it.isNotBlank() } ?: magnet?.let { RemoteQueue.magnetName(it) } ?: "Download"
        val job = runCatching { withQueue(share, settings) { it.send(device.id, magnet, resolved as? ByteArray, name) } }
            .onFailure { com.omniplay.app.log.AppLog.log("send-to", "sending \"$name\" to ${device.name} failed: ${it.javaClass.simpleName}: ${it.message}") }
            .getOrThrow()
        com.omniplay.app.log.AppLog.log("send-to", "sent \"${job.name}\" to ${device.name} via ${share.label}")
        job.name
    }

    private fun <T> withQueue(share: com.omniplay.app.model.NetworkShare, settings: AppSettings, block: (RemoteQueue) -> T): T {
        val queue = RemoteQueue(SmbMailbox(share), me(settings), onJob = { job ->
            com.omniplay.app.log.AppLog.log("send-to", "received \"${job.name}\" from ${job.fromName}")
            val added = runBlocking {
                if (job.magnet != null) transfers.addTorrent(job.magnet)
                else transfers.addTorrent(java.util.Base64.getDecoder().decode(job.torrent))
            }
            val text = "Started \"${added.name}\" (sent from ${job.fromName})."
            _events.tryEmit(text)
            Notifications.remote(context, "Download started", text)
            JobOutcome(true, "Downloading", added.name)
        }, onResult = { result ->
            val text = if (result.ok) "${result.toName} started downloading \"${result.name}\"."
            else "${result.toName} couldn't start \"${result.name}\": ${result.message}"
            _events.tryEmit(text)
            Notifications.remote(context, if (result.ok) "Started on ${result.toName}" else "Not started", text)
        })
        return block(queue)
    }


    private fun me(settings: AppSettings) = Me(settings.deviceId, deviceName(settings), platform)

    /** The name the system gives this device (Settings → About), else its model; nothing to type in. */
    @Suppress("UNUSED_PARAMETER")
    fun deviceName(settings: AppSettings): String =
        runCatching { android.provider.Settings.Global.getString(context.contentResolver, android.provider.Settings.Global.DEVICE_NAME) }
            .getOrNull()?.takeIf { it.isNotBlank() } ?: Build.MODEL ?: "Android device"

    companion object {
        private const val POLL_MS = 8_000L
        private const val HEARTBEAT_MS = 60_000L
        private const val RETRY_UNREACHABLE_MS = 5 * 60_000L
        const val NOT_SET_UP = "That device's share is no longer in Settings."
    }
}
