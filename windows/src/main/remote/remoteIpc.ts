import { BrowserWindow, ipcMain, Notification } from "electron";
import { IPC } from "../../shared/ipc.js";
import { log } from "../log.js";
import type { RemoteDeviceInfo } from "../../shared/types.js";
import { getSettings, updateRemoteSettings } from "../settings.js";
import { addTorrentHere } from "../torrent/torrentIpc.js";
import { resolveSource } from "../torrent/torrentManager.js";
import { connectShare } from "../transfer/smbWrite.js";
import { smbMailbox } from "./smbMailbox.js";
import { localMailbox } from "./localMailbox.js";
import type { Mailbox } from "./remoteQueue.js";
import {
  MAILBOX_ROOT,
  ONLINE_MS,
  RemoteQueue,
  magnetName,
  type RemoteResult,
} from "./remoteQueue.js";

const POLL_MS = 8_000;
const HEARTBEAT_MS = 60_000;

function broadcast(channel: string, payload?: unknown): void {
  for (const win of BrowserWindow.getAllWindows())
    win.webContents.send(channel, payload);
}

function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body }).show();
}

/**
 * The places devices meet: every local folder of this PC (another device reaches it when that
 * folder is shared on the network and added there as a share), every share in the library, and a
 * folder on this PC picked in the old Send-to setting, if any.
 */
interface Box {
  key: string;
  label: string;
  open: () => { mailbox: Mailbox; close: () => void };
}

function boxes(): Box[] {
  const settings = getSettings();
  const list: Box[] = [];
  const seenPaths = new Set<string>();
  const addLocal = (key: string, label: string, path: string) => {
    const norm = path.replace(/[\\/]+$/, "").toLowerCase();
    if (!path || seenPaths.has(norm)) return;
    seenPaths.add(norm);
    list.push({ key, label, open: () => ({ mailbox: localMailbox(path), close: () => {} }) });
  };
  for (const folder of settings.localFolders) addLocal(`local:${folder.id}`, folder.label, folder.path);
  addLocal("local", "this PC", settings.remoteLocalFolder);
  for (const share of settings.networkShares) {
    list.push({
      key: share.id,
      label: share.label || `${share.host}/${share.share}`,
      open: () => {
        const client = connectShare(share);
        return { mailbox: smbMailbox(client, share), close: () => client.close() };
      }
    });
  }
  return list;
}

async function withQueue<T>(
  box: Box,
  fn: (queue: RemoteQueue) => Promise<T>,
): Promise<T> {
  const settings = getSettings();
  const { mailbox, close } = box.open();
  try {
    const queue = new RemoteQueue(
      mailbox,
      { id: settings.deviceId, name: settings.deviceName, platform: "windows" },
      {
        onJob: async (job) => {
          log("send-to", `received "${job.name}" from ${job.fromName}`);
          const source = job.magnet ?? Buffer.from(job.torrent ?? "", "base64");
          const added = await addTorrentHere(source);
          notify(
            "Download started",
            `${added.name} — sent from ${job.fromName}`,
          );
          broadcast(
            IPC.remoteEvent,
            `Started "${added.name}" (sent from ${job.fromName}).`,
          );
          return { ok: true, message: "Downloading", name: added.name };
        },
        onResult: (result: RemoteResult) => {
          const text = result.ok
            ? `${result.toName} started downloading "${result.name}".`
            : `${result.toName} couldn't start "${result.name}": ${result.message}`;
          broadcast(IPC.remoteEvent, text);
          notify(
            result.ok
              ? "Download started on another device"
              : "Download not started",
            text,
          );
        },
      },
    );
    return await fn(queue);
  } finally {
    close();
  }
}

export function registerRemoteHandlers(): void {
  // Per mailbox: when "I'm here" was last written, and the last failure (logged once, not every 8 s).
  const lastHeartbeat = new Map<string, number>();
  const lastError = new Map<string, string>();
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const box of boxes()) {
        try {
          await withQueue(box, async (queue) => {
            if (Date.now() - (lastHeartbeat.get(box.key) ?? 0) > HEARTBEAT_MS) {
              await queue.heartbeat();
              lastHeartbeat.set(box.key, Date.now());
            }
            await queue.poll();
          });
          if (lastError.has(box.key))
            log("send-to", `mailbox on ${box.label} reachable again`);
          lastError.delete(box.key);
        } catch (err) {
          const message = (err as Error).message;
          if (message !== lastError.get(box.key))
            log(
              "send-to",
              `checking the mailbox on ${box.label} failed: ${message}`,
            );
          lastError.set(box.key, message);
        }
      }
    } finally {
      busy = false;
    }
  };
  setInterval(() => void tick(), POLL_MS);
  setTimeout(() => void tick(), 2_000);

  ipcMain.handle(
    IPC.remoteUpdateSettings,
    async (
      _e,
      deviceName: string,
      remoteShareId: string,
      remoteLocalFolder?: string,
    ) => {
      updateRemoteSettings(deviceName, remoteShareId, remoteLocalFolder ?? "");
      lastHeartbeat.clear();
      await tick();
    },
  );

  /** Other devices found in any mailbox (each once, with the place it was last seen). */
  ipcMain.handle(IPC.remoteDevices, async (): Promise<RemoteDeviceInfo[]> => {
    const now = Date.now();
    const byId = new Map<string, RemoteDeviceInfo>();
    for (const box of boxes()) {
      const found = await withQueue(box, (queue) => queue.devices()).catch(
        () => [],
      );
      for (const d of found) {
        const prev = byId.get(d.id);
        if (!prev || d.lastSeen > prev.lastSeen)
          byId.set(d.id, {
            ...d,
            online: now - d.lastSeen < ONLINE_MS,
            via: box.key,
            viaLabel: box.label,
          });
      }
    }
    return [...byId.values()].sort((a, b) => b.lastSeen - a.lastSeen);
  });

  /** Fetches the .torrent here (this computer may have site access the other device doesn't), then sends it. */
  ipcMain.handle(
    IPC.remoteSend,
    async (
      _e,
      deviceId: string,
      via: string,
      source: string,
      title?: string,
    ) => {
      const box = boxes().find((b) => b.key === via);
      if (!box)
        throw new Error("That device's share is no longer in Settings.");
      const resolved = await resolveSource(source);
      const payload =
        typeof resolved === "string"
          ? {
              magnet: resolved,
              name: title || magnetName(resolved) || "Download",
            }
          : { torrent: resolved, name: title || "Download" };
      const sent = await withQueue(box, (queue) =>
        queue.send(deviceId, payload),
      ).catch((err: Error) => {
        log(
          "send-to",
          `sending "${payload.name}" to ${deviceId} failed: ${err.message}`,
        );
        throw err;
      });
      log("send-to", `sent "${sent.name}" to ${deviceId} via ${box.label}`);
      return sent.name;
    },
  );
}

export { MAILBOX_ROOT };
