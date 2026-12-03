import { readdir, readFile as readLocalFile, stat } from "node:fs/promises";
import path from "node:path";
import type { MediaItem, SubtitleTrack } from "../../shared/types.js";
import { decodeSubtitleBytes, findSubtitleFiles, MAX_SUBTITLE_BYTES, toWebVtt, type SubtitleDirEntry, type SubtitleFile } from "../../shared/subtitles.js";
import { getSettings } from "../settings.js";
import { readFile as readSmbFile, relPathFromMediaPath, withShareClient } from "../network/smbClient.js";
import { readdirWithStats } from "../network/smbListing.js";
import { log } from "../log.js";

/** Gives up on subtitles after this long, so a slow share never holds anything up. */
const TIMEOUT_MS = 15_000;

/**
 * The subtitle files that go with a video (next to it, or in a subfolder such as "Subs/"; see
 * findSubtitleFiles), read and converted to WebVTT for the in-app player. Empty when there are
 * none or they can't be read.
 */
export async function findSubtitles(item: MediaItem): Promise<SubtitleTrack[]> {
  if (item.kind !== "video") return [];
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<SubtitleTrack[]>((resolve) => {
    timer = setTimeout(() => {
      log("subtitles", `${item.name}: gave up looking after ${TIMEOUT_MS / 1000} s`);
      resolve([]);
    }, TIMEOUT_MS);
  });
  try {
    return await Promise.race([lookup(item), timeout]);
  } catch (err) {
    log("subtitles", `${item.name}: ${(err as Error).message ?? err}`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function lookup(item: MediaItem): Promise<SubtitleTrack[]> {
  const source = item.source;
  if (source.type === "local") {
    const dir = path.dirname(item.path);
    const files = await findSubtitleFiles(item.name, async (rel) => {
      const entries = await readdir(path.join(dir, ...rel.split("/").filter(Boolean)), { withFileTypes: true });
      return entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory() }));
    });
    return load(item, files, async (f) => {
      const full = path.join(dir, ...f.relPath.split("/"));
      if ((await stat(full)).size > MAX_SUBTITLE_BYTES) throw new Error("too big");
      return readLocalFile(full);
    });
  }
  const share = getSettings().networkShares.find((s) => s.id === source.shareId);
  if (!share) return [];
  const relPath = relPathFromMediaPath(share, item.path);
  const dir = relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "";
  const smbPath = (rel: string) => [dir, rel].filter(Boolean).join("/").replace(/\//g, "\\");
  return withShareClient(share, async (client) => {
    const files = await findSubtitleFiles(item.name, async (rel): Promise<SubtitleDirEntry[]> =>
      (await readdirWithStats(client, smbPath(rel))).map((e) => ({ name: e.name, isDirectory: e.isDirectory, size: e.size }))
    );
    // One at a time: this client can't connect from several requests at once.
    return load(item, files, (f) => readSmbFile(client, smbPath(f.relPath)), 1);
  });
}

async function load(
  item: MediaItem,
  files: SubtitleFile[],
  read: (file: SubtitleFile) => Promise<Uint8Array>,
  concurrency = 4
): Promise<SubtitleTrack[]> {
  const results: Array<SubtitleTrack | null> = new Array(files.length).fill(null);
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const i = next++;
      const f = files[i];
      try {
        const vtt = toWebVtt(decodeSubtitleBytes(await read(f)), f.extension);
        if (vtt.includes("-->")) results[i] = { label: f.label, language: f.language, fileName: f.relPath, vtt };
      } catch (err) {
        log("subtitles", `${item.name}: couldn't read ${f.relPath}: ${(err as Error).message ?? err}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  const found = results.filter((t): t is SubtitleTrack => t != null);
  if (found.length) log("subtitles", `${item.name}: ${found.map((t) => `${t.label} (${t.fileName})`).join(", ")}`);
  return found;
}
