import electron from "electron";
import { promises as fs } from "node:fs";
import type {
  AppSettings,
  NetworkShare,
  SiteProfile,
} from "../shared/types.js";
import { exportResume, importResume } from "./resume.js";
import { exportableSettings, getSettings, importSettings } from "./settings.js";

const FORMAT = "omniplay-settings";

/**
 * Settings → Export / Import: everything set up in the app, in one JSON file, to move it to a new
 * install (or another device). The TV provider sign-in isn't included (sign in again).
 *
 * An export from this app restores it all (the page's own preferences come back to the page,
 * which reloads); one from the Android app brings over what both share (network shares, search
 * sites, TMDb key).
 */
export function registerSettingsTransfer(): void {
  electron.ipcMain.handle(
    "settings:export",
    async (e, local: Record<string, string>) => {
      const win = electron.BrowserWindow.fromWebContents(e.sender) ?? undefined;
      const { canceled, filePath } = await electron.dialog.showSaveDialog(
        win!,
        {
          title: "Export settings",
          defaultPath: "OmniPlay settings.json",
          filters: [{ name: "OmniPlay settings", extensions: ["json"] }],
        },
      );
      if (canceled || !filePath) return null;
      const data = {
        format: FORMAT,
        version: 1,
        platform: "windows",
        exportedAt: Date.now(),
        settings: exportableSettings(),
        resume: exportResume(),
        local,
      };
      await fs.writeFile(filePath, JSON.stringify(data, null, 2), "utf8");
      return filePath;
    },
  );

  electron.ipcMain.handle("settings:import", async (e) => {
    const win = electron.BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const { canceled, filePaths } = await electron.dialog.showOpenDialog(win!, {
      title: "Import settings",
      properties: ["openFile"],
      filters: [{ name: "OmniPlay settings", extensions: ["json"] }],
    });
    if (canceled || !filePaths[0]) return null;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(await fs.readFile(filePaths[0], "utf8")) as Record<
        string,
        unknown
      >;
    } catch {
      throw new Error("This isn't an OmniPlay settings file.");
    }
    if (data.format !== FORMAT)
      throw new Error("This isn't an OmniPlay settings file.");
    const incoming = (data.settings ?? {}) as Record<string, unknown>;
    if (data.platform === "windows") {
      importSettings(incoming as Partial<AppSettings>);
      if (data.resume && typeof data.resume === "object")
        importResume(data.resume as Parameters<typeof importResume>[0]);
      return {
        message: "Settings imported.",
        local: (data.local ?? {}) as Record<string, string>,
      };
    }
    // From the Android app: what both apps have in common.
    const current = getSettings();
    const shares = (
      (incoming.networkShares as Array<Record<string, string>> | undefined) ??
      []
    ).map(
      (o): NetworkShare => ({
        id: o.id || crypto.randomUUID(),
        label: o.label ?? "",
        host: o.host ?? "",
        share: o.share ?? "",
        subPath: o.subPath ?? "",
        domain: o.domain ?? "",
        username: o.username ?? "",
        password: o.password ?? "",
      }),
    );
    const sites = (
      (incoming.siteProfiles as SiteProfile[] | undefined) ?? []
    ).map((s) => ({ ...s, id: s.id || crypto.randomUUID() }));
    importSettings({
      networkShares: [
        ...current.networkShares,
        ...shares.filter(
          (s) => !current.networkShares.some((c) => c.id === s.id),
        ),
      ],
      siteProfiles: [
        ...current.siteProfiles,
        ...sites.filter(
          (s) => !current.siteProfiles.some((c) => c.id === s.id),
        ),
      ],
      tmdbApiKey: (incoming.tmdbApiKey as string) || current.tmdbApiKey,
    });
    return {
      message: `Imported from the Android app: ${shares.length} network share${shares.length === 1 ? "" : "s"}, ${sites.length} search site${sites.length === 1 ? "" : "s"} and the TMDb key. Folders on that device aren't brought over.`,
      local: {},
    };
  });
}
