import electron from "electron";
import type {
  Podcast,
  PodcastEpisode,
  RadioStation,
} from "../../shared/types.js";

const UA = "OmniPlay/1.0 (Windows)";
const RADIO_HOSTS = [
  "de1.api.radio-browser.info",
  "fi1.api.radio-browser.info",
  "de2.api.radio-browser.info",
  "all.api.radio-browser.info",
];

async function get(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(30000),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** Each [key] once (directories sometimes list the same entry twice). */
function unique<T>(list: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  return list.filter((t) => !seen.has(key(t)) && !!seen.add(key(t)));
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() && v !== "null" ? v.trim() : undefined;

/** Stations by name (most listened first), from Radio Browser's mirrors in turn. */
export async function searchStations(query: string): Promise<RadioStation[]> {
  let last: unknown;
  for (const host of RADIO_HOSTS) {
    try {
      const body = await get(
        `https://${host}/json/stations/search?name=${encodeURIComponent(query.trim())}&limit=50&hidebroken=true&order=clickcount&reverse=true`,
      );
      const stations: RadioStation[] = (
        JSON.parse(body) as Array<Record<string, unknown>>
      ).flatMap((o) => {
        const url = str(o.url_resolved) ?? str(o.url);
        if (!url) return [];
        return [
          {
            id: str(o.stationuuid) ?? url,
            name: str(o.name) ?? url,
            url,
            favicon: str(o.favicon),
            country: str(o.countrycode) ?? str(o.country),
            codec: str(o.codec),
            bitrate: typeof o.bitrate === "number" ? o.bitrate : 0,
          },
        ];
      });
      return unique(stations, (s) => s.id);
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error
    ? last
    : new Error("The station directory didn't answer.");
}

/** Podcasts by name, from Apple's podcast directory. */
export async function searchPodcasts(query: string): Promise<Podcast[]> {
  const body = await get(
    `https://itunes.apple.com/search?media=podcast&entity=podcast&limit=30&term=${encodeURIComponent(query.trim())}`,
  );
  const results =
    (JSON.parse(body) as { results?: Array<Record<string, unknown>> })
      .results ?? [];
  const podcasts: Podcast[] = results.flatMap((o) => {
    const feedUrl = str(o.feedUrl);
    if (!feedUrl) return [];
    return [
      {
        feedUrl,
        title: str(o.collectionName) ?? feedUrl,
        author: str(o.artistName),
        artwork: str(o.artworkUrl600) ?? str(o.artworkUrl100),
      },
    ];
  });
  return unique(podcasts, (p) => p.feedUrl);
}

function decode(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(xml: string, name: string): string | undefined {
  const m = new RegExp(
    `<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`,
    "i",
  ).exec(xml);
  return m ? decode(m[1]) || undefined : undefined;
}

function attr(
  xml: string,
  name: string,
  attribute: string,
): string | undefined {
  const m = new RegExp(
    `<${name}\\s[^>]*?${attribute}\\s*=\\s*["']([^"']+)["']`,
    "i",
  ).exec(xml);
  return m ? decode(m[1]) : undefined;
}

/** "1:02:03", "62:03" or "3723" → seconds. */
function duration(text: string | undefined): number {
  if (!text) return 0;
  return text
    .split(":")
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isFinite(n))
    .reduce((acc, n) => acc * 60 + n, 0);
}

/** A podcast and its episodes (newest first), from its RSS feed. */
export function parseFeed(
  feedUrl: string,
  xml: string,
): { podcast: Podcast; episodes: PodcastEpisode[] } {
  const channel = xml.split(/<item[\s>]/i)[0];
  const title =
    tag(channel.replace(/<image[\s\S]*?<\/image>/i, ""), "title") ?? feedUrl;
  const artwork =
    attr(channel, "itunes:image", "href") ??
    tag(/<image[\s\S]*?<\/image>/i.exec(channel)?.[0] ?? "", "url");
  const podcast: Podcast = {
    feedUrl,
    title,
    author: tag(channel, "itunes:author"),
    artwork,
  };
  const episodes: PodcastEpisode[] = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const item = m[0];
    const url = attr(item, "enclosure", "url");
    if (!url) continue;
    const date = tag(item, "pubDate");
    episodes.push({
      id: tag(item, "guid") ?? url,
      feedUrl,
      podcastTitle: title,
      title: tag(item, "title") ?? "Episode",
      url,
      published: date ? Date.parse(date) || 0 : 0,
      durationSec: duration(tag(item, "itunes:duration")),
      artwork: attr(item, "itunes:image", "href") ?? artwork,
    });
  }
  episodes.sort((a, b) => (b.published ?? 0) - (a.published ?? 0));
  return { podcast, episodes: unique(episodes, (e) => e.id) };
}

export function registerAudioHandlers(): void {
  electron.ipcMain.handle("audio:searchStations", (_e, query: string) =>
    searchStations(query),
  );
  electron.ipcMain.handle("audio:searchPodcasts", (_e, query: string) =>
    searchPodcasts(query),
  );
  electron.ipcMain.handle("audio:feed", async (_e, feedUrl: string) =>
    parseFeed(feedUrl, await get(feedUrl)),
  );
}
