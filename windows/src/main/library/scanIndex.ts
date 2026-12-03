// Default import, read when used: the SMB scanner (and this) also load in plain Node tests.
import electron from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { MediaItem } from "../../shared/types.js";

/**
 * What each folder held at the last scan, with the folder's own modified time. A folder's modified
 * time changes whenever something is added, removed or renamed directly in it, so a folder whose
 * time hasn't changed is taken from here instead of being read again — rescans of a big, mostly
 * unchanged library only look at what changed. A full read still happens once a day and from
 * Settings' Scan buttons, to catch anything this can miss (a file rewritten in place).
 */
export interface FolderEntry {
  modifiedAt: number;
  files: MediaItem[];
  /** Subfolder paths (as the scanner uses them). */
  subfolders: string[];
}

export interface SourceIndex {
  /** When this folder/share was last read in full. */
  fullAt: number;
  folders: Record<string, FolderEntry>;
}

/** A full read at least this often. */
export const FULL_SCAN_EVERY_MS = 24 * 3600_000;

function indexPath(key: string): string {
  return path.join(electron.app.getPath("userData"), "scan-index", `${key.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
}

export async function loadSourceIndex(key: string): Promise<SourceIndex | null> {
  try {
    return JSON.parse(await fs.readFile(indexPath(key), "utf8")) as SourceIndex;
  } catch {
    return null;
  }
}

export async function saveSourceIndex(key: string, index: SourceIndex): Promise<void> {
  const file = indexPath(key);
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(`${file}.tmp`, JSON.stringify(index));
    await fs.rename(`${file}.tmp`, file);
  } catch {
    // next scan reads everything again; fine
  }
}

/** Whether a scan of this source should read every folder (no index, or the last full read is old). */
export function needsFullScan(index: SourceIndex | null, force: boolean): boolean {
  return force || !index || Date.now() - index.fullAt > FULL_SCAN_EVERY_MS;
}

/** The cached copy of a folder, if its modified time is known and unchanged. */
export function unchangedFolder(index: SourceIndex | null, folder: string, modifiedAt: number): FolderEntry | null {
  if (!index || !modifiedAt) return null;
  const entry = index.folders[folder];
  return entry && entry.modifiedAt === modifiedAt ? entry : null;
}
