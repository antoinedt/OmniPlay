import { app, net, protocol } from "electron";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { log } from "../log.js";

/**
 * Artwork kept on this PC: every poster the Library shows goes through `omni-art://`, which serves
 * it from the app's artwork folder and downloads it (once) when it isn't there yet. Files are
 * named after the image's address, and an item's artwork address changes whenever its artwork
 * does (a new fetch, an edit), so a changed poster is fetched fresh and the old file simply stops
 * being used; the folder is trimmed to the most recently used files when it grows too big.
 */
export const ARTWORK_SCHEME = "omni-art";
const MAX_BYTES = 400 * 1024 * 1024;
const dir = () => path.join(app.getPath("userData"), "artwork-cache");
const inFlight = new Map<string, Promise<string | null>>();

/** Call before app ready. */
export function registerArtworkScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: ARTWORK_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

function fileFor(url: string): string {
  return path.join(dir(), createHash("sha1").update(url).digest("hex"));
}

async function download(url: string, file: string): Promise<string | null> {
  try {
    const res = await net.fetch(url);
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    await fs.mkdir(dir(), { recursive: true });
    await fs.writeFile(`${file}.tmp`, bytes);
    await fs.rename(`${file}.tmp`, file);
    await fs.writeFile(`${file}.type`, type);
    return file;
  } catch (err) {
    log("artwork", `cache download failed for ${url}: ${(err as Error).message}`);
    return null;
  }
}

/** Call after app ready. */
export function handleArtworkScheme(): void {
  protocol.handle(ARTWORK_SCHEME, async (request) => {
    const url = new URL(request.url).searchParams.get("u") ?? "";
    if (!/^https?:\/\//i.test(url)) return new Response(null, { status: 400 });
    const file = fileFor(url);
    let cached = await fs.stat(file).then(() => file, () => null);
    if (!cached) {
      let job = inFlight.get(url);
      if (!job) {
        job = download(url, file).finally(() => inFlight.delete(url));
        inFlight.set(url, job);
      }
      cached = await job;
    } else {
      // Marks it recently used, for trimming.
      const now = new Date();
      void fs.utimes(cached, now, now).catch(() => undefined);
    }
    if (!cached) return net.fetch(url); // not an image we could keep: show it anyway
    const [bytes, type] = await Promise.all([fs.readFile(cached), fs.readFile(`${cached}.type`, "utf8").catch(() => "image/jpeg")]);
    return new Response(bytes, { headers: { "content-type": type, "cache-control": "max-age=31536000, immutable" } });
  });
  setTimeout(() => void trimArtworkCache(), 30_000);
}

/** Drops the least recently used files once the folder is over its size limit. */
async function trimArtworkCache(): Promise<void> {
  try {
    const names = (await fs.readdir(dir())).filter((n) => !n.includes("."));
    const files = await Promise.all(
      names.map(async (n) => {
        const st = await fs.stat(path.join(dir(), n));
        return { n, size: st.size, used: st.mtimeMs };
      })
    );
    let total = files.reduce((sum, f) => sum + f.size, 0);
    for (const f of files.sort((a, b) => a.used - b.used)) {
      if (total <= MAX_BYTES * 0.8) break;
      await fs.rm(path.join(dir(), f.n), { force: true });
      await fs.rm(path.join(dir(), `${f.n}.type`), { force: true });
      total -= f.size;
    }
  } catch {
    // nothing cached yet
  }
}
