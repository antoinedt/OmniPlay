import type { MediaItem } from "./types.js";

export interface EpisodeInfo {
  show: string;
  season: number;
  episode: number;
}

const EPISODE = /^(.*?)[\s._-]+S(\d{1,2})[\s._-]?E(\d{1,3})/i;
/** "Show 1x05" */
const EPISODE_X = /^(.*?)[\s._-]+(\d{1,2})x(\d{2,3})\b/i;
/** Anime-style "[Group] Show - 05 [1080p]" (season 1). */
const EPISODE_DASH = /^(.*?)\s+-\s+(\d{1,4})(?:v\d)?(?:\s*[[(]|\s*$)/;
const GROUP_TAG = /^\s*\[[^\]]*]\s*/;

function clean(raw: string): string {
  return raw.replace(GROUP_TAG, "").replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
}

/** What a file name says: "The.Bear.S05E03", "Show 1x05", "[Group] Show - 05"; null for a movie. */
export function episodeInfoOf(name: string): EpisodeInfo | null {
  let m = EPISODE.exec(name);
  if (m && clean(m[1])) return { show: clean(m[1]), season: Number(m[2]), episode: Number(m[3]) };
  m = EPISODE_X.exec(name);
  if (m && clean(m[1])) return { show: clean(m[1]), season: Number(m[2]), episode: Number(m[3]) };
  m = EPISODE_DASH.exec(name.replace(/\.[^.]+$/, ""));
  if (m && clean(m[1])) return { show: clean(m[1]), season: 1, episode: Number(m[2]) };
  return null;
}

/** The episode an item is: season/episode set in edit info (the show is its title), else its file name. */
export function episodeOf(item: MediaItem): EpisodeInfo | null {
  if (item.season != null && item.episode != null) {
    const show = item.title?.trim() || episodeInfoOf(item.name)?.show || item.name.replace(/\.[^.]+$/, "").replace(/[._]+/g, " ").trim();
    return { show, season: item.season, episode: item.episode };
  }
  return episodeInfoOf(item.name);
}

export function episodeCode(season: number, episode: number): string {
  return `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
}
