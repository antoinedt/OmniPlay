import { useEffect, useState } from "react";
import type {
  EpisodeProgress,
  Podcast,
  PodcastEpisode,
  RadioStation,
} from "../../shared/types.js";

/**
 * Audio, kept on this PC: saved radio stations, followed podcasts and where each episode was
 * left — plus the one audio player of the app (it keeps playing on every page).
 */
export interface AudioState {
  stations: RadioStation[];
  podcasts: Podcast[];
  progress: EpisodeProgress[];
}

export interface NowPlaying {
  title: string;
  subtitle: string;
  artwork?: string;
  /** A radio station (no seeking, no saved position). */
  live: boolean;
  playing: boolean;
  buffering: boolean;
  positionMs: number;
  durationMs: number;
  error?: string;
  episode?: PodcastEpisode;
  station?: RadioStation;
}

const KEY = "audio.state";
let state: AudioState = load();
let now: NowPlaying | null = null;
const listeners = new Set<() => void>();

function load(): AudioState {
  try {
    const s = JSON.parse(
      localStorage.getItem(KEY) ?? "null",
    ) as Partial<AudioState> | null;
    return {
      stations: s?.stations ?? [],
      podcasts: s?.podcasts ?? [],
      progress: s?.progress ?? [],
    };
  } catch {
    return { stations: [], podcasts: [], progress: [] };
  }
}

function emit() {
  for (const l of listeners) l();
}

function save(next: AudioState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // not kept; fine
  }
  emit();
}

export function useAudio(): { state: AudioState; now: NowPlaying | null } {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return { state, now };
}

// ---- Library ----

export function toggleStation(station: RadioStation) {
  save({
    ...state,
    stations: state.stations.some((s) => s.id === station.id)
      ? state.stations.filter((s) => s.id !== station.id)
      : [...state.stations, station],
  });
}

export function follow(podcast: Podcast) {
  save({
    ...state,
    podcasts: [
      ...state.podcasts.filter((p) => p.feedUrl !== podcast.feedUrl),
      podcast,
    ],
  });
}

export function unfollow(feedUrl: string) {
  save({
    ...state,
    podcasts: state.podcasts.filter((p) => p.feedUrl !== feedUrl),
  });
}

export function progressOf(id: string): EpisodeProgress | undefined {
  return state.progress.find((p) => p.episode.id === id);
}

function saveProgress(
  episode: PodcastEpisode,
  positionMs: number,
  durationMs: number,
) {
  // Within the last 30 s (or 97 %): finished.
  const finished =
    durationMs > 0 &&
    (positionMs >= durationMs - 30000 || positionMs >= durationMs * 0.97);
  const entry: EpisodeProgress = {
    episode,
    positionMs,
    durationMs,
    updatedAt: Date.now(),
    finished,
  };
  save({
    ...state,
    progress: [
      entry,
      ...state.progress.filter((p) => p.episode.id !== episode.id),
    ].slice(0, 300),
  });
}

/** Episodes started and not finished, most recent first (Home). */
export function continueListening(s: AudioState = state): EpisodeProgress[] {
  return s.progress
    .filter((p) => !p.finished && p.positionMs > 15000)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

// ---- Player ----

const audio = new Audio();
audio.preload = "auto";

function setNow(change: Partial<NowPlaying>) {
  if (!now) return;
  now = { ...now, ...change };
  emit();
}

audio.addEventListener("playing", () =>
  setNow({ playing: true, buffering: false, error: undefined }),
);
audio.addEventListener("pause", () => setNow({ playing: false }));
audio.addEventListener("waiting", () => setNow({ buffering: true }));
audio.addEventListener("error", () =>
  setNow({ playing: false, buffering: false, error: "Couldn't play this." }),
);
audio.addEventListener("ended", () => {
  if (now?.episode)
    saveProgress(now.episode, audio.duration * 1000, audio.duration * 1000);
  setNow({ playing: false });
});
let lastSaved = 0;
audio.addEventListener("timeupdate", () => {
  if (!now) return;
  const positionMs = audio.currentTime * 1000;
  const durationMs = Number.isFinite(audio.duration)
    ? audio.duration * 1000
    : now.durationMs;
  now = { ...now, positionMs, durationMs };
  if (now.episode && Date.now() - lastSaved > 5000) {
    lastSaved = Date.now();
    saveProgress(now.episode, positionMs, durationMs);
  } else emit();
});

export function playStation(station: RadioStation) {
  const sub = [
    station.country,
    station.codec &&
      (station.bitrate
        ? `${station.codec} ${station.bitrate} kbps`
        : station.codec),
  ]
    .filter(Boolean)
    .join(" · ");
  now = {
    title: station.name,
    subtitle: sub,
    artwork: station.favicon,
    live: true,
    playing: false,
    buffering: true,
    positionMs: 0,
    durationMs: 0,
    station,
  };
  audio.src = station.url;
  void audio
    .play()
    .catch(() =>
      setNow({ buffering: false, error: "Couldn't play this station." }),
    );
  emit();
}

/** Plays [episode] from where it was left (unless finished). */
export function playEpisode(episode: PodcastEpisode) {
  const saved = progressOf(episode.id);
  const start = saved && !saved.finished ? saved.positionMs : 0;
  now = {
    title: episode.title,
    subtitle: episode.podcastTitle,
    artwork: episode.artwork,
    live: false,
    playing: false,
    buffering: true,
    positionMs: start,
    durationMs: (episode.durationSec ?? 0) * 1000,
    episode,
  };
  audio.src = episode.url;
  audio.currentTime = start / 1000;
  void audio
    .play()
    .catch(() =>
      setNow({ buffering: false, error: "Couldn't play this episode." }),
    );
  emit();
}

export function togglePlay() {
  if (audio.paused) void audio.play();
  else audio.pause();
}

export function seekBy(ms: number) {
  if (!now || now.live) return;
  audio.currentTime = Math.max(0, audio.currentTime + ms / 1000);
}

export function seekTo(ms: number) {
  if (!now || now.live) return;
  audio.currentTime = ms / 1000;
}

export function stopAudio() {
  if (now?.episode && audio.currentTime > 0)
    saveProgress(
      now.episode,
      audio.currentTime * 1000,
      (audio.duration || 0) * 1000,
    );
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  now = null;
  emit();
}

export function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h} h ${m} min` : `${Math.max(1, m)} min`;
}
