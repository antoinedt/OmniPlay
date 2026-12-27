const API = "https://api.themoviedb.org/3";
export const TMDB_IMAGES = "https://image.tmdb.org/t/p";

/** This PC's language as "fr-CA", then "fr", then English. */
export function languagesOf(locale: string = Intl.DateTimeFormat().resolvedOptions().locale): string[] {
  const { language, region } = new Intl.Locale(locale);
  const regional = region ? `${language}-${region}` : language;
  return [...new Set([regional, language, "en-US"])].filter((l) => l !== "en");
}

/** One TMDb page; null when there's no such page (404). */
export async function tmdbRequest<T>(path: string, params: Record<string, string>, apiKey: string, signal?: AbortSignal): Promise<T | null> {
  const res = await fetch(`${API}${path}?${new URLSearchParams({ api_key: apiKey, ...params })}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}
