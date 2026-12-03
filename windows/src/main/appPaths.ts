import { app } from "electron";
import path from "node:path";

// The installed app keeps its data (settings, library, downloads list) in %APPDATA%\OmniPlay.
// Imported first in index.ts, before any store opens that folder.
if (app.isPackaged) {
  app.setPath("userData", path.join(app.getPath("appData"), "OmniPlay"));
}
