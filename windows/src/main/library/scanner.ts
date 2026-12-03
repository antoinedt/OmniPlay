import { promises as fs } from "node:fs";
import path from "node:path";
import { classifyExtension } from "../../shared/types.js";
import type { LocalFolder, MediaItem } from "../../shared/types.js";
import { runPool } from "./pool.js";
import { loadSourceIndex, needsFullScan, saveSourceIndex, unchangedFolder, type SourceIndex } from "./scanIndex.js";

const SKIP_DIR_NAMES = new Set([".git", "node_modules", "$RECYCLE.BIN", "System Volume Information"]);
const MAX_DEPTH = 12;
/** Folders read at the same time within one library folder. */
const CONCURRENCY = 6;

/** What a finished scan of one folder or share found. */
export interface SourceScanResult {
  /** False when the folder/share itself couldn't be read (unplugged drive, offline share): the
   *  caller must then keep what the library already has instead of treating everything as gone. */
  complete: boolean;
  seenIds: Set<string>;
}

/**
 * Scans a local folder for media files, reading several subfolders at once and handing each
 * folder's media to `onBatch` as soon as it's read, so the library fills in while the scan runs.
 * Folders unchanged since the last scan (same modified time) come from the scan index instead of
 * being read again, unless `full`. Symlinks are not followed to avoid cycles.
 */
export async function scanLocalFolder(
  folder: LocalFolder,
  onBatch: (items: MediaItem[]) => void = () => undefined,
  excluded: ReadonlySet<string> = new Set(),
  full = false
): Promise<SourceScanResult> {
  const key = `local-${folder.id}`;
  const previous = await loadSourceIndex(key);
  const readAll = needsFullScan(previous, full);
  const index: SourceIndex = { fullAt: readAll ? Date.now() : previous!.fullAt, folders: {} };
  const seenIds = new Set<string>();
  let rootReadable = true;
  const isExcluded = (fullPath: string) => {
    const rel = path.relative(folder.path, fullPath).split(path.sep).join("/");
    return excluded.has(`local:${folder.id}:${rel}`);
  };
  await runPool([{ dir: folder.path, depth: 0 }], CONCURRENCY, async ({ dir, depth }, push) => {
    const modifiedAt = await fs.stat(dir).then((s) => s.mtimeMs, () => -1);
    if (modifiedAt < 0) {
      if (depth === 0) rootReadable = false;
      return;
    }
    const cached = readAll ? null : unchangedFolder(previous, dir, modifiedAt);
    if (cached) {
      index.folders[dir] = cached;
      for (const item of cached.files) seenIds.add(item.id);
      if (cached.files.length > 0) onBatch(cached.files);
      for (const sub of cached.subfolders) if (!isExcluded(sub) && depth + 1 <= MAX_DEPTH) push({ dir: sub, depth: depth + 1 });
      return;
    }
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      if (depth === 0) rootReadable = false;
      return;
    }
    const files: { fullPath: string; name: string; ext: string; kind: MediaItem["kind"] }[] = [];
    const subfolders: string[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIR_NAMES.has(entry.name) || entry.name.startsWith(".")) continue;
        subfolders.push(fullPath);
        if (isExcluded(fullPath)) continue;
        if (depth + 1 <= MAX_DEPTH) push({ dir: fullPath, depth: depth + 1 });
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).slice(1);
        const kind = classifyExtension(ext);
        if (kind !== "other") files.push({ fullPath, name: entry.name, ext, kind });
      }
    }
    const stats = await Promise.all(files.map((f) => fs.stat(f.fullPath).catch(() => null)));
    const batch: MediaItem[] = [];
    files.forEach((f, i) => {
      const stat = stats[i];
      if (!stat) return;
      seenIds.add(f.fullPath);
      batch.push({
        // Stable (not random) so a rescan's items line up by id with what was there before —
        // db.ts relies on that to carry forward fetched artwork/info across rescans.
        id: f.fullPath,
        name: f.name,
        path: f.fullPath,
        kind: f.kind,
        extension: f.ext.toLowerCase(),
        sizeBytes: stat.size,
        modifiedAt: stat.mtimeMs,
        source: { type: "local", folderId: folder.id }
      });
    });
    index.folders[dir] = { modifiedAt, files: batch, subfolders };
    if (batch.length > 0) onBatch(batch);
  });
  if (rootReadable) await saveSourceIndex(key, index);
  return { complete: rootReadable, seenIds };
}
