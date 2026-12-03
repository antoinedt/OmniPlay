import { DEFAULT_FRAME_AT, orderedSources } from "../../shared/types.js";
import type { FetchCandidate, FetchSources, MediaItem, NetworkShare, SearchGroup } from "../../shared/types.js";
import { episodeCode, episodeInfoOf } from "../../shared/episodes.js";
import { guessTitle } from "../artwork/artworkFetcher.js";
import { extractThumbnail } from "./metadataScanner.js";

const PER_SEARCH = 6;
const USER_AGENT = "Mozilla/5.0 (OmniPlay; +desktop app) windows/0.1";
const MUSICBRAINZ_USER_AGENT = "OmniPlay/1.0 (+https://github.com/antoinedt/OmniPlay)";
const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/w500";

async function getJson<T>(url: string, userAgent?: string): Promise<T> {
  const res = await fetch(url, { headers: userAgent ? { "User-Agent": userAgent } : undefined, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function itunes(term: string, entity: string): Promise<FetchCandidate[]> {
  type R = { artworkUrl100?: string; trackName?: string; collectionName?: string; releaseDate?: string };
  const data = await getJson<{ results: R[] }>(
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=${entity}&limit=${PER_SEARCH}`,
    USER_AGENT
  );
  return data.results.map((r) => ({
    source: "iTunes",
    title: r.trackName || r.collectionName || undefined,
    year: r.releaseDate?.slice(0, 4),
    artworkUrl: r.artworkUrl100?.replace(/\d+x\d+bb(\.\w+)$/, "600x600bb$1")
  }));
}

async function tmdb(apiKey: string, kind: "movie" | "tv", query: string, year?: string): Promise<FetchCandidate[]> {
  type R = { title?: string; name?: string; poster_path?: string | null; release_date?: string; first_air_date?: string };
  const yearParam = year ? (kind === "movie" ? `&year=${encodeURIComponent(year)}` : `&first_air_date_year=${encodeURIComponent(year)}`) : "";
  const data = await getJson<{ results: R[] }>(
    `https://api.themoviedb.org/3/search/${kind}?api_key=${encodeURIComponent(apiKey)}&query=${encodeURIComponent(query)}${yearParam}`
  );
  return data.results.slice(0, PER_SEARCH).map((r) => ({
    source: "TMDb",
    title: r.title || r.name || undefined,
    year: (r.release_date || r.first_air_date)?.slice(0, 4) || undefined,
    artworkUrl: r.poster_path ? `${TMDB_IMAGE_BASE}${r.poster_path}` : undefined
  }));
}

async function musicBrainz(query: string): Promise<FetchCandidate[]> {
  type R = { id: string; title?: string; date?: string };
  const data = await getJson<{ releases: R[] }>(
    `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(query)}&fmt=json&limit=${PER_SEARCH}`,
    MUSICBRAINZ_USER_AGENT
  );
  // The Cover Art Archive's front cover (a release without one just shows no image).
  return data.releases.map((r) => ({
    source: "MusicBrainz",
    title: r.title,
    year: r.date?.slice(0, 4),
    artworkUrl: `https://coverartarchive.org/release/${r.id}/front-500`
  }));
}

/**
 * Fetch from edit info: runs every search the automatic Fetch would try (each source switched
 * on, in order; for an episode "Show S01E02", "Show Season 1" and "Show") and returns all their
 * results, so the user picks the right one instead of the first hit being taken.
 */
export async function searchCandidates(
  item: MediaItem,
  typed: { title?: string; year?: string; season?: number | null; episode?: number | null },
  sources: FetchSources,
  networkShares: NetworkShare[],
  tmdbApiKey: string
): Promise<SearchGroup[]> {
  const guessed = guessTitle(item.name);
  const manual = typed.season != null && typed.episode != null ? { season: typed.season, episode: typed.episode } : null;
  const fileEp = !manual && item.kind === "video" ? episodeInfoOf(item.name) : null;
  const show = typed.title?.trim() || fileEp?.show || guessed.title;
  const ep = manual ?? (fileEp ? { season: fileEp.season, episode: fileEp.episode } : null);
  const year = typed.year?.trim() || guessed.year || "";
  const queries = ep
    ? [`${show} ${episodeCode(ep.season, ep.episode)}`, `${show} Season ${ep.season}`, show]
    : [year && item.kind === "video" ? `${show} ${year}` : show];
  const groups: SearchGroup[] = [];
  const run = async (source: string, query: string, search: () => Promise<FetchCandidate[]>) => {
    try {
      groups.push({ source, query, results: await search() });
    } catch (err) {
      groups.push({ source, query, results: [], error: (err as Error).message });
    }
  };
  for (const source of orderedSources(sources)) {
    if (source === "itunes" && (item.kind === "video" || item.kind === "audio")) {
      for (const [i, q] of queries.entries()) {
        const entity = item.kind === "audio" ? "song" : !ep ? "movie" : i === 0 ? "tvEpisode" : "tvSeason";
        await run("iTunes", q, () => itunes(q, entity));
      }
    } else if (source === "tmdb" && item.kind === "video") {
      if (!tmdbApiKey) groups.push({ source: "TMDb", query: show, results: [], error: "no API key in Settings" });
      else if (ep) for (const q of queries) await run("TMDb", q, () => tmdb(tmdbApiKey, "tv", q));
      else {
        await run("TMDb", `${show} (movie)`, () => tmdb(tmdbApiKey, "movie", show, year || undefined));
        await run("TMDb", `${show} (TV)`, () => tmdb(tmdbApiKey, "tv", show));
      }
    } else if (source === "musicbrainz" && item.kind === "audio") {
      await run("MusicBrainz", show, () => musicBrainz(show));
    } else if (source === "frame" && item.kind === "video") {
      const at = sources.frameAt ?? DEFAULT_FRAME_AT;
      await run("Frame", `at ${at} s`, async () => {
        const thumb = await extractThumbnail(item, networkShares, at);
        return thumb ? [{ source: "Frame", artworkUrl: thumb }] : [];
      });
    }
  }
  return groups;
}
