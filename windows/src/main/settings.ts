import Store from "electron-store";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import type { AppSettings, LocalFolder, NetworkShare, SiteProfile } from "../shared/types.js";

const defaults: AppSettings = {
  localFolders: [],
  networkShares: [],
  siteProfiles: [],
  tmdbApiKey: "",
  torrentDownloadFolder: "",
  deviceId: "",
  deviceName: "",
  remoteShareId: "",
  remoteLocalFolder: "",
  excludedFolders: [],
  showExcludedFolders: false
};

const store = new Store<AppSettings>({
  name: "omniplay.settings",
  defaults
});

export function getSettings(): AppSettings {
  return {
    localFolders: store.get("localFolders"),
    networkShares: store.get("networkShares"),
    siteProfiles: store.get("siteProfiles"),
    tmdbApiKey: store.get("tmdbApiKey", ""),
    torrentDownloadFolder: store.get("torrentDownloadFolder", ""),
    deviceId: deviceId(),
    // The PC's own name (nothing to type in), so the other devices list it as that.
    deviceName: hostname(),
    remoteShareId: store.get("remoteShareId", ""),
    remoteLocalFolder: store.get("remoteLocalFolder", ""),
    excludedFolders: store.get("excludedFolders", []),
    showExcludedFolders: store.get("showExcludedFolders", false)
  };
}

function deviceId(): string {
  let id = store.get("deviceId", "");
  if (!id) {
    id = randomUUID();
    store.set("deviceId", id);
  }
  return id;
}

/** One mailbox at a time: a local folder wins over a share. */
export function updateRemoteSettings(deviceName: string, remoteShareId: string, remoteLocalFolder = ""): void {
  store.set("deviceName", deviceName.trim());
  store.set("remoteShareId", remoteLocalFolder ? "" : remoteShareId);
  store.set("remoteLocalFolder", remoteLocalFolder);
}

export function setFolderExcluded(key: string, excluded: boolean): void {
  const current = store.get("excludedFolders", []).filter((k) => k !== key);
  store.set("excludedFolders", excluded ? [...current, key] : current);
}

export function setShowExcludedFolders(show: boolean): void {
  store.set("showExcludedFolders", show);
}

/** What Settings → Export writes (this PC's own id stays out: it identifies this device). */
export function exportableSettings(): Partial<AppSettings> {
  const { deviceId: _id, deviceName: _name, ...rest } = store.store;
  return rest;
}

/** Settings → Import: replaces what the file has (this PC's id is kept). */
export function importSettings(incoming: Partial<AppSettings>): void {
  const { deviceId: _id, deviceName: _name, ...rest } = incoming;
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined && key in defaults) store.set(key as keyof AppSettings, value as never);
  }
}

export function updateTmdbApiKey(tmdbApiKey: string): void {
  store.set("tmdbApiKey", tmdbApiKey);
}

/** Empty resets to the default (Downloads/OmniPlay). */
export function updateTorrentDownloadFolder(folder: string): void {
  store.set("torrentDownloadFolder", folder);
}

export function addLocalFolder(path: string, label: string): LocalFolder {
  const folder: LocalFolder = { id: randomUUID(), path, label: label || path };
  const folders = store.get("localFolders");
  folders.push(folder);
  store.set("localFolders", folders);
  return folder;
}

export function removeLocalFolder(id: string): void {
  store.set(
    "localFolders",
    store.get("localFolders").filter((f) => f.id !== id)
  );
}

export function updateLocalFolder(folder: LocalFolder): void {
  const folders = store.get("localFolders").map((f) => (f.id === folder.id ? folder : f));
  store.set("localFolders", folders);
}

export function addNetworkShare(share: Omit<NetworkShare, "id">): NetworkShare {
  const full: NetworkShare = { ...share, id: randomUUID() };
  const shares = store.get("networkShares");
  shares.push(full);
  store.set("networkShares", shares);
  return full;
}

export function removeNetworkShare(id: string): void {
  store.set(
    "networkShares",
    store.get("networkShares").filter((s) => s.id !== id)
  );
}

export function updateNetworkShare(share: NetworkShare): void {
  const shares = store.get("networkShares").map((s) => (s.id === share.id ? share : s));
  store.set("networkShares", shares);
}

export function addSiteProfile(profile: Omit<SiteProfile, "id">): SiteProfile {
  const full: SiteProfile = { ...profile, id: randomUUID() };
  const profiles = store.get("siteProfiles");
  profiles.push(full);
  store.set("siteProfiles", profiles);
  return full;
}

export function removeSiteProfile(id: string): void {
  store.set(
    "siteProfiles",
    store.get("siteProfiles").filter((p) => p.id !== id)
  );
}

export function updateSiteProfile(profile: SiteProfile): void {
  const profiles = store.get("siteProfiles").map((p) => (p.id === profile.id ? profile : p));
  store.set("siteProfiles", profiles);
}
