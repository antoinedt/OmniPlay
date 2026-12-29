import { searchKey } from "../../shared/episodes.js";
import type { MediaItem, SharedMovie, SharedPerson } from "../../shared/types.js";
import { languagesOf, TMDB_IMAGES, tmdbRequest } from "./tmdb.js";

interface MovieHit {
  id: number;
  title?: string;
  original_title?: string;
}

interface MovieDetails {
  title?: string;
  overview?: string;
  genres?: { name?: string }[];
  release_date?: string;
  runtime?: number;
  backdrop_path?: string | null;
  credits?: {
    cast?: { name?: string; character?: string; profile_path?: string | null }[];
    crew?: { name?: string; job?: string; profile_path?: string | null }[];
  };
}

const MAX_CAST = 15;
/** The crew shown, in this order. */
const CREW_JOBS = ["Director", "Screenplay", "Writer", "Original Music Composer"];
const RELEASE_NOISE =
  /[([]?\b(2160p|1080p|720p|576p|480p|4k|uhd|hdr\d*|x26[45]|h ?26[45]|hevc|av1|web|webrip|web-?dl|bluray|blu-ray|bdrip|brrip|dvdrip|hdtv|remux|repack|proper|multi|vff|vfq|vostfr|truefrench)\b/i;

/**
 * The names to look a movie up by, best first: its whole file name without year and quality
 * ("La Bataille de Gaulle - J'écris ton nom", which tells two parts apart), then its title. A
 * title typed by hand is the only one. Same rules as Android.
 */
export function movieNames(item: Pick<MediaItem, "name" | "title" | "titleEdited">): string[] {
  const title = item.title?.trim();
  if (item.titleEdited && title) return [title];
  let name = item.name.replace(/\.[^.]+$/, "").replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  const noise = RELEASE_NOISE.exec(name);
  if (noise && noise.index > 0) name = name.slice(0, noise.index);
  // The year closes the title ("Inception (2010)"); one at the very start is part of it ("2001 …").
  const year = [...name.matchAll(/[\s([]+(?:19|20)\d{2}\b/g)].pop();
  if (year && year.index > 0) name = name.slice(0, year.index);
  name = name.replace(/[\s\-([]+$/, "").trim();
  return [...new Set([name, title ?? ""].filter(Boolean))];
}

/** Description, genres, length, picture, cast and crew of a movie, from TMDb, in this PC's language (English for whatever isn't translated). */
export async function lookupMovie(names: string[], year: string | undefined, apiKey: string, signal?: AbortSignal, locale?: string): Promise<SharedMovie | null> {
  const languages = languagesOf(locale);
  const id = await findMovie(names, year, languages[0], apiKey, signal);
  if (id == null) return null;
  const movie: SharedMovie = { tmdbId: id, genres: [], cast: [], crew: [] };
  for (const language of languages) {
    const d = await tmdbRequest<MovieDetails>(`/movie/${id}`, { language, append_to_response: "credits" }, apiKey, signal);
    if (!d) break;
    movie.title ||= d.title?.trim() || undefined;
    movie.year ||= d.release_date?.slice(0, 4) || undefined;
    movie.runtimeMinutes ||= d.runtime || undefined;
    if (!movie.genres.length) movie.genres = (d.genres ?? []).flatMap((g) => (g.name ? [g.name] : []));
    movie.overview ||= d.overview?.trim() || undefined;
    movie.backdropUrl ||= d.backdrop_path ? `${TMDB_IMAGES}/w1280${d.backdrop_path}` : undefined;
    if (!movie.cast.length) movie.cast = castOf(d);
    if (!movie.crew.length) movie.crew = crewOf(d);
    if (movie.overview && movie.genres.length) break;
  }
  return movie;
}

const photo = (path?: string | null) => (path ? `${TMDB_IMAGES}/w185${path}` : undefined);

function castOf(d: MovieDetails): SharedPerson[] {
  return (d.credits?.cast ?? [])
    .flatMap((p) => (p.name ? [{ name: p.name, role: p.character?.trim() || undefined, photoUrl: photo(p.profile_path) }] : []))
    .slice(0, MAX_CAST);
}

/** One entry per person, with all of their jobs ("Director, Screenplay"). */
function crewOf(d: MovieDetails): SharedPerson[] {
  const people = new Map<string, SharedPerson>();
  for (const job of CREW_JOBS) {
    for (const p of d.credits?.crew ?? []) {
      if (p.job !== job || !p.name) continue;
      const label = job === "Original Music Composer" ? "Music" : job;
      const had = people.get(p.name);
      if (had) had.role = `${had.role}, ${label}`;
      else people.set(p.name, { name: p.name, role: label, photoUrl: photo(p.profile_path) });
    }
  }
  return [...people.values()];
}

/**
 * The movie's TMDb id: a result with exactly one of these names, else the first one of that year.
 * Without either, none: a home video must not get some film's description.
 */
async function findMovie(names: string[], year: string | undefined, language: string, apiKey: string, signal?: AbortSignal): Promise<number | undefined> {
  const search = async (query: string, more: Record<string, string>) =>
    (await tmdbRequest<{ results?: MovieHit[] }>("/search/movie", { query, language, ...more }, apiKey, signal))?.results ?? [];
  let sameYear: number | undefined;
  const searches: Record<string, string>[] = year ? [{ year }, {}] : [{}];
  for (const more of searches) {
    for (const name of names) {
      const hits = await search(name, more);
      const wanted = searchKey(name);
      const exact = hits.find((h) => [h.title, h.original_title].some((t) => t && searchKey(t) === wanted));
      if (exact) return exact.id;
      if (more.year) sameYear ??= hits[0]?.id;
    }
    if (sameYear != null) return sameYear;
  }
  return undefined;
}
