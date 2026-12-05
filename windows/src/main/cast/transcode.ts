import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";
import { log } from "../log.js";

// A Chromecast's own player can't decode Dolby (AC-3 / E-AC-3 / Atmos), DTS or TrueHD audio: the
// video plays silently. For those files the media server sends the TV a version made on the fly by
// the bundled ffmpeg: the video copied as it is, the audio converted to stereo AAC.

/** Audio codecs (ffmpeg names) a Chromecast can't play itself. */
const UNPLAYABLE_AUDIO = new Set(["ac3", "eac3", "dts", "dca", "truehd", "mlp"]);

export interface Probe {
  audio?: string;
  video?: string;
  /** Seconds. */
  duration?: number;
}

/** The bundled ffmpeg (unpacked from the app archive in an installed app), or null if it's missing. */
export function ffmpegPath(): string | null {
  const p = ffmpegStatic as unknown as string | null;
  return p ? p.replace(/app\.asar([\\/])/, "app.asar.unpacked$1") : null;
}

/** Reads the codecs and length of `input` (a file path or http URL) from ffmpeg's header dump. */
export function probe(input: string): Promise<Probe> {
  const bin = ffmpegPath();
  if (!bin) return Promise.resolve({});
  return new Promise((resolve) => {
    const ff = spawn(bin, ["-hide_banner", "-nostdin", "-i", input], { windowsHide: true });
    let text = "";
    const timer = setTimeout(() => ff.kill("SIGKILL"), 20_000);
    ff.stderr.on("data", (d: Buffer) => (text += d.toString()));
    ff.on("error", () => resolve({}));
    ff.on("close", () => {
      clearTimeout(timer);
      const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
      resolve({
        audio: /Stream #\d+:\d+[^:\n]*: Audio: ([a-z0-9_]+)/.exec(text)?.[1],
        video: /Stream #\d+:\d+[^:\n]*: Video: ([a-z0-9_]+)/.exec(text)?.[1],
        duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : undefined
      });
    });
  });
}

export function needsAudioTranscode(p: Probe): boolean {
  return !!p.audio && UNPLAYABLE_AUDIO.has(p.audio);
}

/** Starts ffmpeg writing a fragmented MP4 of `input` from `startSeconds` to its stdout. */
export function startTranscode(input: string, startSeconds: number, videoCodec?: string): ChildProcessWithoutNullStreams {
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error"];
  if (startSeconds > 0) args.push("-ss", String(startSeconds));
  args.push("-i", input, "-map", "0:v:0?", "-map", "0:a:0", "-c:v", "copy");
  if (videoCodec === "hevc") args.push("-tag:v", "hvc1");
  args.push("-c:a", "aac", "-ac", "2", "-b:a", "192k", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "pipe:1");
  log("cast", `transcoding audio to AAC from ${Math.round(startSeconds)} s`);
  const ff = spawn(ffmpegPath()!, args, { windowsHide: true });
  ff.stderr.on("data", (d: Buffer) => log("cast", `ffmpeg: ${d.toString().trim()}`));
  return ff;
}
