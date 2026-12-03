import { IconButton } from "../components/Icon.js";
import type { FetchSources } from "../../shared/types.js";
import { FETCH_SOURCE_LABELS, sourceOrder } from "../../shared/types.js";
import { loadSources, saveSources } from "../lib/fetchPrefs.js";
import { useEffect, useState } from "react";
import ArtworkFetchSection from "../components/ArtworkFetchSection.js";
import FormDialog from "../components/FormDialog.js";
import VersionSection from "../components/VersionSection.js";
import type {
  AppSettings,
  LocalFolder,
  MediaItem,
  NetworkShare,
  SiteProfile,
} from "../../shared/types.js";

const EMPTY_SHARE = {
  label: "",
  host: "",
  share: "",
  subPath: "",
  domain: "",
  username: "",
  password: "",
};
const EMPTY_PROFILE = {
  label: "",
  searchUrlTemplate: "",
  resultItemSelector: "",
  titleSelector: "",
  linkSelector: "",
  sizeSelector: "",
  seedersSelector: "",
  detailPageLinkSelector: "",
  useHeadlessBrowser: false,
};

export default function SettingsPage({
  settings,
  refreshSettings,
}: {
  settings: AppSettings;
  refreshSettings: () => Promise<void>;
}) {
  return (
    <div className="page">
      <div className="page-header">
        <h1>Settings</h1>
      </div>

      <Collapsible title="Local & shared folders" id="folders">
        <SharesSection settings={settings} refreshSettings={refreshSettings} />
      </Collapsible>
      <Collapsible title="Artwork & info" id="artwork">
        <TmdbSection settings={settings} refreshSettings={refreshSettings} />
      </Collapsible>
      {/* Search sites, and where downloads are saved. */}
      <Collapsible title="Search" id="search">
        <ProfilesSection
          settings={settings}
          refreshSettings={refreshSettings}
        />
        <DownloadsSection
          settings={settings}
          refreshSettings={refreshSettings}
        />
      </Collapsible>
      {/* Logs, Update and the version: always last. */}
      <SettingsFileSection />
      <VersionSection />
    </div>
  );
}

/** This PC's folders, as rows of the "Local and shared folders" list, and adding one. */
/** A section that folds: its title opens / closes it (closed at first; the choice is remembered). */
function Collapsible({
  title,
  id,
  children,
}: {
  title: string;
  id: string;
  children: React.ReactNode;
}) {
  const key = `settings.open.${id}`;
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(key, next ? "1" : "0");
    } catch {
      // not remembered; fine
    }
  }
  return (
    <section className={`settings-section collapsible${open ? " open" : ""}`}>
      <h2>
        <button
          className="collapsible-head"
          onClick={toggle}
          aria-expanded={open}
        >
          <span>{title}</span>
          <span className="collapsible-chevron" aria-hidden="true">
            {open ? "▴" : "▾"}
          </span>
        </button>
      </h2>
      {open && children}
    </section>
  );
}

function useLocalFolders(
  settings: AppSettings,
  refreshSettings: () => Promise<void>,
) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState("");

  async function addFolder() {
    const path = await window.api.pickFolder();
    if (!path) return;
    const folderLabel = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    await window.api.addFolder(path, folderLabel);
    await refreshSettings();
  }

  async function remove(id: string) {
    if (id === editingId) cancelEdit();
    await window.api.removeFolder(id);
    await refreshSettings();
  }

  function startEdit(folder: LocalFolder) {
    setEditingId(folder.id);
    setLabel(folder.label);
  }

  function cancelEdit() {
    setEditingId(null);
    setLabel("");
  }

  async function saveLabel(folder: LocalFolder) {
    await window.api.updateFolder({ ...folder, label });
    cancelEdit();
    await refreshSettings();
  }

  async function changeFolder(folder: LocalFolder) {
    const path = await window.api.pickFolder();
    if (!path) return;
    await window.api.updateFolder({ ...folder, path });
    await refreshSettings();
  }

  const rows = settings.localFolders.map((f) =>
    editingId === f.id ? (
      <li key={f.id}>
        <input
          className="text-input"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <span className="settings-item-sub">{f.path}</span>
        <button className="btn btn-small" onClick={() => void changeFolder(f)}>
          Change folder…
        </button>
        <button
          className="btn btn-small btn-primary"
          onClick={() => void saveLabel(f)}
        >
          Save
        </button>
        <button className="btn btn-small" onClick={cancelEdit}>
          Cancel
        </button>
      </li>
    ) : (
      <li key={f.id}>
        <span className="settings-item-label">{f.label}</span>
        <span className="settings-item-sub">{f.path}</span>
        <IconButton
          icon="edit"
          label="Edit"
          className="btn-small"
          onClick={() => startEdit(f)}
        />
        <IconButton
          icon="delete"
          label="Remove"
          className="btn-small btn-danger"
          onClick={() => void remove(f.id)}
        />
      </li>
    ),
  );
  return { rows, addFolder };
}

function TmdbSection({
  settings,
  refreshSettings,
}: {
  settings: AppSettings;
  refreshSettings: () => Promise<void>;
}) {
  const [key, setKey] = useState(settings.tmdbApiKey);
  const [saved, setSaved] = useState(false);
  const [sources, setSources] = useState(loadSources);
  function updateSources(next: FetchSources) {
    setSources(next);
    saveSources(next);
  }
  function move(i: number, by: number) {
    const order = sourceOrder(sources);
    const [k] = order.splice(i, 1);
    order.splice(i + by, 0, k);
    updateSources({ ...sources, order });
  }

  async function save() {
    await window.api.updateTmdbApiKey(key);
    setSaved(true);
    await refreshSettings();
  }

  return (
    <>
      {/* Tried in this order; each can be switched off. (Fetch's popup starts from these.) */}
      <ul className="settings-list source-order">
        {sourceOrder(sources).map((k, i, all) => (
          <li key={k}>
            <label className="checkbox-label settings-item-label">
              <input
                type="checkbox"
                checked={sources[k]}
                onChange={(e) =>
                  updateSources({ ...sources, [k]: e.target.checked })
                }
              />
              {i + 1}. {FETCH_SOURCE_LABELS[k]}
            </label>
            <button
              className="btn btn-small"
              aria-label={`Move ${FETCH_SOURCE_LABELS[k]} up`}
              disabled={i === 0}
              onClick={() => move(i, -1)}
            >
              ↑
            </button>
            <button
              className="btn btn-small"
              aria-label={`Move ${FETCH_SOURCE_LABELS[k]} down`}
              disabled={i === all.length - 1}
              onClick={() => move(i, 1)}
            >
              ↓
            </button>
          </li>
        ))}
      </ul>
      <div className="form-grid">
        <input
          className="text-input wide"
          placeholder="TMDb API key"
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setSaved(false);
          }}
        />
      </div>
      <div className="form-actions">
        <button
          className="btn"
          onClick={() => void save()}
          disabled={key === settings.tmdbApiKey}
        >
          Save
        </button>
        {saved && <span className="hint-inline">Saved.</span>}
      </div>
      {/* Fetching for a folder of the library (was its own "Fetch" section). */}
      <ArtworkFetchSection settings={settings} embedded />
    </>
  );
}

function DownloadsSection({
  settings,
  refreshSettings,
}: {
  settings: AppSettings;
  refreshSettings: () => Promise<void>;
}) {
  const [folder, setFolder] = useState("");

  useEffect(() => {
    void window.api.getTorrentDownloadFolder().then(setFolder);
  }, [settings.torrentDownloadFolder]);

  async function change(next: string) {
    await window.api.updateTorrentDownloadFolder(next);
    await refreshSettings();
  }

  async function pick() {
    const picked = await window.api.pickFolder();
    if (picked) await change(picked);
  }

  return (
    <div className="settings-subsection">
      <ul className="settings-list">
        <li>
          <span className="settings-item-label">Download location</span>
          <span className="settings-item-sub" title={folder}>
            {folder}
            {!settings.torrentDownloadFolder && " (default)"}
          </span>
          <button className="btn btn-small" onClick={() => void pick()}>
            Change…
          </button>
          {settings.torrentDownloadFolder && (
            <button className="btn btn-small" onClick={() => void change("")}>
              Use default
            </button>
          )}
        </li>
      </ul>
    </div>
  );
}

function SharesSection({
  settings,
  refreshSettings,
}: {
  settings: AppSettings;
  refreshSettings: () => Promise<void>;
}) {
  const [form, setForm] = useState({ ...EMPTY_SHARE });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [formTest, setFormTest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const folders = useLocalFolders(settings, refreshSettings);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function edit(share: NetworkShare) {
    const { id, ...rest } = share;
    setForm(rest);
    setEditingId(id);
    setFormTest(null);
    setDialogOpen(true);
  }

  function add() {
    setForm({ ...EMPTY_SHARE });
    setEditingId(null);
    setFormTest(null);
    setDialogOpen(true);
  }

  function cancelEdit() {
    setForm({ ...EMPTY_SHARE });
    setEditingId(null);
    setDialogOpen(false);
  }

  async function testForm() {
    setFormTest("Testing…");
    const result = await window.api.testShare({
      ...form,
      id: editingId ?? "new",
    });
    setFormTest(result.ok ? "Connection OK" : `Failed: ${result.error}`);
  }

  async function save() {
    if (!form.host || !form.share) return;
    setBusy(true);
    try {
      if (editingId) {
        await window.api.updateShare({ ...form, id: editingId });
      } else {
        await window.api.addShare(form);
      }
      setForm({ ...EMPTY_SHARE });
      setEditingId(null);
      setDialogOpen(false);
      await refreshSettings();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (id === editingId) cancelEdit();
    await window.api.removeShare(id);
    await refreshSettings();
  }

  async function test(share: NetworkShare) {
    setTestResult("Testing…");
    const result = await window.api.testShare(share);
    setTestResult(result.ok ? "Connection OK" : `Failed: ${result.error}`);
  }

  return (
    <>
      {/* This PC's folders and the network shares in one list (a share has a Test button). */}
      <ul className="settings-list">
        {folders.rows}
        {settings.networkShares.map((s) => (
          <li key={s.id}>
            <span className="settings-item-label">
              {s.label || `${s.host}/${s.share}`}
            </span>
            <button className="btn btn-small" onClick={() => void test(s)}>
              Test
            </button>
            <IconButton
              icon="edit"
              label="Edit"
              className="btn-small"
              onClick={() => edit(s)}
            />
            <IconButton
              icon="delete"
              label="Remove"
              className="btn-small btn-danger"
              onClick={() => void remove(s.id)}
            />
          </li>
        ))}
      </ul>
      {testResult && <p className="hint-inline">{testResult}</p>}
      {/* Excluded folders (left out of scans) are hidden in Folders unless this is on. */}
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={settings.showExcludedFolders}
          onChange={async (e) => {
            await window.api.setShowExcludedFolders(e.target.checked);
            await refreshSettings();
          }}
        />
        Show excluded folders
      </label>
      <div className="form-actions">
        <button className="btn" onClick={() => void folders.addFolder()}>
          + Folder
        </button>
        <button className="btn" onClick={add}>
          + Share
        </button>
        {/* Scans both: this PC's folders and the shares. */}
        <ScanButton
          label="Scan"
          disabled={
            settings.localFolders.length === 0 &&
            settings.networkShares.length === 0
          }
          scan={async () => {
            const local = await window.api.scanLibrary();
            return settings.networkShares.length > 0
              ? window.api.scanNetwork()
              : local;
          }}
        />
      </div>
      {dialogOpen && (
        <FormDialog
          title={
            editingId
              ? `Edit “${form.label || form.host}”`
              : "Add a network share"
          }
          onClose={cancelEdit}
        >
          <div className="form-grid">
            <input
              className="text-input"
              placeholder="Label"
              value={form.label}
              onChange={(e) => set("label", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Host / IP"
              value={form.host}
              onChange={(e) => set("host", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Share name"
              value={form.share}
              onChange={(e) => set("share", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Sub-path (optional)"
              value={form.subPath}
              onChange={(e) => set("subPath", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Domain (optional)"
              value={form.domain}
              onChange={(e) => set("domain", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Username"
              value={form.username}
              onChange={(e) => set("username", e.target.value)}
            />
            <input
              className="text-input"
              type="password"
              placeholder="Password"
              value={form.password}
              onChange={(e) => set("password", e.target.value)}
            />
          </div>
          {formTest && <p className="hint-inline">{formTest}</p>}
          <div className="form-actions">
            <button
              className="btn btn-primary"
              onClick={() => void save()}
              disabled={busy || !form.host || !form.share}
            >
              {editingId ? "Save changes" : "Add share"}
            </button>
            <button
              className="btn"
              onClick={() => void testForm()}
              disabled={!form.host || !form.share}
            >
              Test
            </button>
            <button className="btn" onClick={cancelEdit}>
              Cancel
            </button>
          </div>
        </FormDialog>
      )}
    </>
  );
}

function ProfilesSection({
  settings,
  refreshSettings,
}: {
  settings: AppSettings;
  refreshSettings: () => Promise<void>;
}) {
  const [form, setForm] = useState({ ...EMPTY_PROFILE });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function edit(profile: SiteProfile) {
    const { id, ...rest } = profile;
    setForm(rest);
    setEditingId(id);
    setDialogOpen(true);
  }

  function add() {
    setForm({ ...EMPTY_PROFILE });
    setEditingId(null);
    setDialogOpen(true);
  }

  function cancelEdit() {
    setForm({ ...EMPTY_PROFILE });
    setEditingId(null);
    setDialogOpen(false);
  }

  async function save() {
    if (!form.label || !form.searchUrlTemplate || !form.resultItemSelector)
      return;
    setBusy(true);
    try {
      if (editingId) {
        await window.api.updateSiteProfile({ ...form, id: editingId });
      } else {
        await window.api.addSiteProfile(form as Omit<SiteProfile, "id">);
      }
      setForm({ ...EMPTY_PROFILE });
      setEditingId(null);
      setDialogOpen(false);
      await refreshSettings();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (id === editingId) cancelEdit();
    await window.api.removeSiteProfile(id);
    await refreshSettings();
  }

  return (
    <>
      <ul className="settings-list">
        {settings.siteProfiles.map((p) => (
          <li key={p.id}>
            <span className="settings-item-label">{p.label}</span>
            <IconButton
              icon="edit"
              label="Edit"
              className="btn-small"
              onClick={() => edit(p)}
            />
            <IconButton
              icon="delete"
              label="Remove"
              className="btn-small btn-danger"
              onClick={() => void remove(p.id)}
            />
          </li>
        ))}
      </ul>
      <div className="form-actions">
        <button className="btn" onClick={add}>
          Add site…
        </button>
      </div>
      {dialogOpen && (
        <FormDialog
          title={editingId ? `Edit “${form.label}”` : "Add a search site"}
          onClose={cancelEdit}
        >
          <div className="form-grid">
            <input
              className="text-input"
              placeholder="Label"
              value={form.label}
              onChange={(e) => set("label", e.target.value)}
            />
            <input
              className="text-input wide"
              placeholder="Search URL template, e.g. https://example.com/search?q={query}"
              value={form.searchUrlTemplate}
              onChange={(e) => set("searchUrlTemplate", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Result item selector, e.g. table.results tr"
              value={form.resultItemSelector}
              onChange={(e) => set("resultItemSelector", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Title selector, e.g. .title a"
              value={form.titleSelector}
              onChange={(e) => set("titleSelector", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Link selector, e.g. a.magnet"
              value={form.linkSelector}
              onChange={(e) => set("linkSelector", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Size selector (optional)"
              value={form.sizeSelector}
              onChange={(e) => set("sizeSelector", e.target.value)}
            />
            <input
              className="text-input"
              placeholder="Seeders selector (optional)"
              value={form.seedersSelector}
              onChange={(e) => set("seedersSelector", e.target.value)}
            />
            <input
              className="text-input wide"
              placeholder="Detail-page link selector (optional, if the link goes to a detail page first)"
              value={form.detailPageLinkSelector}
              onChange={(e) => set("detailPageLinkSelector", e.target.value)}
            />
          </div>
          <label className="profile-toggle" style={{ marginBottom: 12 }}>
            <input
              type="checkbox"
              checked={form.useHeadlessBrowser}
              onChange={(e) => set("useHeadlessBrowser", e.target.checked)}
            />
            Site renders results with JavaScript (use a hidden browser window to
            fetch it — slower, but works when "View Page Source" doesn't show
            the results)
          </label>
          <div className="form-actions">
            <button
              className="btn btn-primary"
              onClick={() => void save()}
              disabled={
                busy ||
                !form.label ||
                !form.searchUrlTemplate ||
                !form.resultItemSelector
              }
            >
              {editingId ? "Save changes" : "Add site"}
            </button>
            <button className="btn" onClick={cancelEdit}>
              Cancel
            </button>
          </div>
        </FormDialog>
      )}
    </>
  );
}

/** Scans folders or shares for media (moved here from the Library page), and says how many were found. */
function ScanButton({
  label,
  scan,
  source,
  disabled,
}: {
  label: string;
  scan: () => Promise<MediaItem[]>;
  source?: "local" | "network";
  disabled?: boolean;
}) {
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  async function run() {
    setScanning(true);
    setResult(null);
    try {
      const items = await scan();
      const count = source
        ? items.filter((i) => i.source.type === source).length
        : items.length;
      setFailed(false);
      setResult(
        `Found ${count} item${count === 1 ? "" : "s"}. They're in the Library.`,
      );
    } catch (err) {
      setFailed(true);
      setResult((err as Error).message);
    } finally {
      setScanning(false);
    }
  }
  return (
    <>
      <button
        className="btn btn-primary"
        onClick={() => void run()}
        disabled={scanning || disabled}
      >
        {scanning ? "Scanning…" : label}
      </button>
      {result && <span className={failed ? "error" : "notice"}>{result}</span>}
    </>
  );
}

/**
 * Export everything set up in the app to a file (to move it to a new install or another device),
 * or import such a file; the page reloads after an import so every part picks it up.
 */
function SettingsFileSection() {
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const clean = (err: unknown) =>
    (err as Error).message.replace(
      /^Error invoking remote method '[^']+': (Error: )?/,
      "",
    );
  async function exportFile() {
    const local: Record<string, string> = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key) local[key] = localStorage.getItem(key) ?? "";
      }
    } catch {
      // page preferences unavailable: the rest is still exported
    }
    try {
      const path = await window.api.exportSettings(local);
      if (path) {
        setFailed(false);
        setMessage(
          `Exported to ${path}. It includes share passwords: keep it private.`,
        );
      }
    } catch (err) {
      setFailed(true);
      setMessage(`Export failed: ${clean(err)}`);
    }
  }
  async function importFile() {
    try {
      const result = await window.api.importSettings();
      if (!result) return;
      try {
        for (const [key, value] of Object.entries(result.local))
          localStorage.setItem(key, value);
      } catch {
        // page preferences not restored; the rest is
      }
      window.alert(`${result.message}\n\nOmniPlay reloads to use them.`);
      window.location.reload();
    } catch (err) {
      setFailed(true);
      setMessage(`Import failed: ${clean(err)}`);
    }
  }
  return (
    <section className="settings-section">
      <div className="form-row">
        <span className="settings-item-label">Settings</span>
        <button className="btn" onClick={() => void exportFile()}>
          Export…
        </button>
        <button className="btn" onClick={() => void importFile()}>
          Import…
        </button>
      </div>
      {message && <p className={failed ? "error" : "hint-inline"}>{message}</p>}
    </section>
  );
}
