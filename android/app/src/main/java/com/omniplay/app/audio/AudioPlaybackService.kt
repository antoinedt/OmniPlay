package com.omniplay.app.audio

import android.content.Intent
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.omniplay.app.di.ServiceLocator

/**
 * Keeps radio and podcasts playing while the app is in the background: a media session (lock
 * screen / notification controls) over the Audio player, run as a foreground media service so
 * Android doesn't cut its network or stop it.
 */
class AudioPlaybackService : MediaSessionService() {
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        val player = ServiceLocator.audioPlayer.exoPlayer() ?: run { stopSelf(); return }
        session = MediaSession.Builder(this, player).build().also { addSession(it) }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    /** Swiped away from recent apps while paused: nothing to keep alive. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = session?.player
        if (p == null || !p.playWhenReady) stopSelf()
    }

    override fun onDestroy() {
        session?.let { removeSession(it); it.release() }
        session = null
        super.onDestroy()
    }
}
