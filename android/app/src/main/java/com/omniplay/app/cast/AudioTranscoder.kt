package com.omniplay.app.cast

import android.content.Context
import com.antonkarpenko.ffmpegkit.FFmpegKit
import com.antonkarpenko.ffmpegkit.FFmpegKitConfig
import com.antonkarpenko.ffmpegkit.FFprobeKit
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.InputStream

/**
 * A Chromecast's own player can't decode Dolby (AC-3 / E-AC-3 / Atmos), DTS or TrueHD audio: the
 * video plays silently. For those files the TV gets a copy made on the fly by ffmpeg: the video
 * copied as it is, the audio converted to stereo AAC.
 */
object AudioTranscoder {
    private val UNPLAYABLE_AUDIO = setOf("ac3", "eac3", "dts", "dca", "truehd", "mlp")

    data class Probe(val audio: String?, val video: String?, val duration: Double?)

    private fun log(message: String) = com.omniplay.app.log.AppLog.log("cast", message)

    /** The codecs and length of the file at [url] (blocking, up to ~20 s). */
    fun probe(url: String): Probe {
        val info = runCatching { FFprobeKit.getMediaInformation(url, 20_000)?.mediaInformation }.getOrNull()
            ?: return Probe(null, null, null)
        val streams = info.streams.orEmpty()
        return Probe(
            audio = streams.firstOrNull { it.type == "audio" }?.codec,
            video = streams.firstOrNull { it.type == "video" }?.codec,
            duration = info.duration?.toDoubleOrNull()
        )
    }

    fun needsTranscode(p: Probe) = p.audio != null && p.audio in UNPLAYABLE_AUDIO

    /** Converts through a named pipe: ffmpeg writes a fragmented MP4 into it, the server reads it. */
    fun transcoder(context: Context, videoCodec: String?) = MediaHttpServer.Transcoder { input, start ->
        val pipe = FFmpegKitConfig.registerNewFFmpegPipe(context)
        val args = mutableListOf("-hide_banner", "-nostdin", "-loglevel", "error", "-y")
        if (start > 0) args += listOf("-ss", start.toString())
        args += listOf("-i", input, "-map", "0:v:0?", "-map", "0:a:0", "-c:v", "copy")
        if (videoCodec == "hevc") args += listOf("-tag:v", "hvc1")
        args += listOf(
            "-c:a", "aac", "-ac", "2", "-b:a", "192k",
            "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", pipe
        )
        log("converting the audio to AAC from $start s")
        val opened = java.util.concurrent.atomic.AtomicBoolean(false)
        val session = FFmpegKit.executeWithArgumentsAsync(args.toTypedArray(), { s ->
            if (s.returnCode?.isValueSuccess != true && s.returnCode?.isValueCancel != true) {
                log("ffmpeg stopped (${s.returnCode}): ${s.allLogsAsString?.takeLast(600)}")
            }
            // ffmpeg failed before opening the pipe: unblock the reader waiting for it.
            if (!opened.get()) runCatching { FileOutputStream(pipe).close() }
        }, null, null)
        val stream = FileInputStream(pipe)
        opened.set(true)
        object : FilterInputStream(stream) {
            override fun close() {
                FFmpegKit.cancel(session.sessionId)
                runCatching { super.close() }
                FFmpegKitConfig.closeFFmpegPipe(pipe)
            }
        } as InputStream
    }
}
