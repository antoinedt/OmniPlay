import { createRequire } from "node:module";
import type SMB2 from "smb2";

// The smb2 package's readdir() keeps only names, though the server sends each entry's size,
// dates and "is a folder" flag in the same reply. These use its own request plumbing to keep
// them: one listing per folder, no probing of names to tell folders from files.
const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SMB2Forge = require("smb2/lib/tools/smb2-forge") as { request: (name: string, params: any, connection: any, cb: (err: any, res?: any) => void) => void };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SMB2Connection = require("smb2/lib/tools/smb2-connection") as { requireConnect: (fn: (...args: any[]) => void) => (...args: any[]) => void };

export interface SmbEntry {
  name: string;
  isDirectory: boolean;
  size: number;
  /** Last write time, epoch ms (0 when unknown). */
  modifiedAt: number;
}

const FILE_ATTRIBUTE_DIRECTORY = 0x10;
const EPOCH_DIFF = 116444736000000000n; // 1601-01-01 to 1970-01-01, in 100 ns units

/** A Windows FILETIME (8 bytes, little endian) as epoch ms; 0 when missing. */
export function fileTimeMs(buffer: Buffer | undefined): number {
  if (!buffer || buffer.length < 8) return 0;
  const value = buffer.readBigUInt64LE(0);
  return value > EPOCH_DIFF ? Number((value - EPOCH_DIFF) / 10000n) : 0;
}

function u64(buffer: Buffer | undefined): number {
  return buffer && buffer.length >= 8 ? Number(buffer.readBigUInt64LE(0)) : 0;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const listWithStats = SMB2Connection.requireConnect(function (this: any, path: string, cb: (err: Error | null, entries?: SmbEntry[]) => void) {
  const connection = this;
  SMB2Forge.request("open_folder", { path }, connection, (err, file) => {
    if (err) return cb(err);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all: any[] = [];
    const next = () =>
      SMB2Forge.request("query_directory", file, connection, (qErr, files) => {
        if (files) all.push(...files);
        if (qErr && qErr.code === "STATUS_NO_MORE_FILES") {
          SMB2Forge.request("close", file, connection, () =>
            cb(
              null,
              all
                .filter((f) => f.Filename !== "." && f.Filename !== "..")
                .map((f) => ({
                  name: f.Filename as string,
                  isDirectory: ((f.FileAttributes as number) & FILE_ATTRIBUTE_DIRECTORY) !== 0,
                  size: u64(f.EndofFile),
                  modifiedAt: fileTimeMs(f.LastWriteTime)
                }))
            )
          );
          return;
        }
        if (qErr) return SMB2Forge.request("close", file, connection, () => cb(qErr));
        next();
      });
    next();
  });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const folderTime = SMB2Connection.requireConnect(function (this: any, path: string, cb: (err: Error | null, ms?: number) => void) {
  const connection = this;
  SMB2Forge.request("open_folder", { path }, connection, (err, file) => {
    if (err) return cb(err);
    const ms = fileTimeMs(file?.LastWriteTime);
    SMB2Forge.request("close", file, connection, () => cb(null, ms));
  });
});

/** A folder's entries with size, date and folder flag. */
export function readdirWithStats(client: SMB2, path: string): Promise<SmbEntry[]> {
  return new Promise((resolve, reject) => listWithStats.call(client, path, (err: Error | null, entries?: SmbEntry[]) => (err ? reject(err) : resolve(entries ?? []))));
}

/** A folder's last write time (epoch ms; 0 when unknown), without listing it. */
export function folderModifiedAt(client: SMB2, path: string): Promise<number> {
  return new Promise((resolve, reject) => folderTime.call(client, path, (err: Error | null, ms?: number) => (err ? reject(err) : resolve(ms ?? 0))));
}
