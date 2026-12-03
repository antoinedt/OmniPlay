import { useEffect, useMemo, useState } from "react";
import ImageViewer from "../components/ImageViewer.js";
import { folderSegmentsForItem } from "../lib/folderTree.js";
import type { AppSettings, LibraryScanStatus, MediaItem } from "../../shared/types.js";
import FilterBar from "../components/FilterBar.js";
import CastDialog from "../components/CastDialog.js";
import CopyDialog from "../components/CopyDialog.js";
import MediaBrowser from "../components/MediaBrowser.js";
import { IconButton } from "../components/Icon.js";
import SiteSearchResults, { type SiteSearchRequest } from "../components/SiteSearchResults.js";
import StreamPlayer from "../components/StreamPlayer.js";
import CinemaHome, { type ResumeEntry } from "../components/CinemaHome.js";
import MediaDetailsPanel from "../components/MediaDetailsPanel.js";
import TvPlayer from "../components/TvPlayer.js";
import { nextEpisode } from "../lib/nextEpisode.js";
import type { Tab } from "../App.js";

interface ActiveStream {
  item: MediaItem;
  url: string;
  token: string;
}

export default function LibraryPage({
  settings,
  refreshSettings,
  view,
  onNavigate
}: {
  settings: AppSettings;
  refreshSettings: () => Promise<void>;
  /** Home (Cinema rows) or the folder browser: chosen in the side menu. */
  view: "home" | "folders";
  onNavigate: (tab: Tab) => void;
}) {
  const onOpenDownloads = () => onNavigate("downloads");
  const [copying, setCopying] = useState<MediaItem | null>(null);
  const [casting, setCasting] = useState<MediaItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [filter, setFilter] = useState("");
  // The term last sent to the search sites with the Search button (null: no site search shown).
  const [siteSearch, setSiteSearch] = useState<SiteSearchRequest | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [stream, setStream] = useState<ActiveStream | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);

  const [scan, setScan] = useState<LibraryScanStatus>({ scanning: false, found: 0 });
  const [resume, setResume] = useState<ResumeEntry[]>([]);
  const [detail, setDetail] = useState<MediaItem | null>(null);
  // A folder for Folders to open (a music folder picked on Home).
  const [openPath, setOpenPath] = useState<string[] | null>(null);
  // A picture shown in the app, with the other pictures of its folder.
  const [viewing, setViewing] = useState<{ images: MediaItem[]; start: number } | null>(null);
  const [watchingChannel, setWatchingChannel] = useState<{ id: number; name: string } | null>(null);

  // Opened a show (or searched) from Home: the ‹ Home button, the mouse Back button, or
  // Alt+← go back to the rows.
  function backToHome() {
    onSearchTextChange("");
    setSelectedTags([]);
  }
  useEffect(() => {
    if (view !== "home" || (!filter.trim() && selectedTags.length === 0)) return;
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) backToHome();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key === "ArrowLeft") backToHome();
    };
    window.addEventListener("mouseup", onMouse);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mouseup", onMouse);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, filter, selectedTags]);

  // The episode after the one playing: worked out once per video, not on every redraw.
  const playingId = stream?.item.id;
  const nextUp = useMemo(() => (stream ? nextEpisode(items, stream.item) : null), [playingId, items]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Continue watching" — refreshed when the library changes and whenever a video is closed.
  useEffect(() => {
    if (stream) return;
    void window.api.listResume().then(setResume).catch(() => {});
  }, [stream, items]);

  // The library refreshes itself in the background (at startup, and after a scan/copy/download),
  // announcing changes a few times a second while it fills in. Refetches never overlap: a change
  // that arrives mid-fetch just triggers one more fetch afterwards.
  useEffect(() => {
    let alive = true;
    let inFlight = false;
    let again = false;
    const refresh = async () => {
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      do {
        again = false;
        const latest = await window.api.getLibraryItems();
        if (alive) setItems(latest);
      } while (again && alive);
      inFlight = false;
    };
    void refresh();
    void window.api.getLibraryScanStatus().then((s) => alive && setScan(s));
    const offChanged = window.api.onLibraryChanged(() => void refresh());
    const offStatus = window.api.onLibraryScanStatus(setScan);
    return () => {
      alive = false;
      offChanged();
      offStatus();
    };
  }, []);

  // Closes whichever stream was active whenever a new one starts, and on unmount.
  useEffect(() => {
    if (!stream) return;
    return () => {
      void window.api.closeNetworkStream(stream.token);
    };
  }, [stream]);

  async function open(item: MediaItem) {
    setError(null);
    try {
      // Pictures show in the app; other files open in their usual app; video and audio play here
      // (so the position is remembered and can be continued on another device).
      if (item.kind === "image") {
        viewImage(item);
      } else if (item.kind !== "video" && item.kind !== "audio") {
        await window.api.openItem(item);
      } else {
        const { url, token } = await window.api.openNetworkStream(item);
        setStream({ item, url, token });
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function viewImage(item: MediaItem) {
    const dir = (i: MediaItem) => i.path.replace(/[\\/][^\\/]*$/, "");
    const images = items
      .filter((i) => i.kind === "image" && dir(i) === dir(item))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const list = images.length > 0 ? images : [item];
    setViewing({ images: list, start: Math.max(0, list.findIndex((i) => i.id === item.id)) });
  }

  async function download(item: MediaItem) {
    setError(null);
    setDownloading(item.id);
    setDownloadProgress(null);
    const unsubscribe = window.api.onNetworkDownloadProgress(({ bytesWritten, totalBytes }) => {
      setDownloadProgress(totalBytes > 0 ? bytesWritten / totalBytes : null);
    });
    try {
      await window.api.downloadNetworkItem(item);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      unsubscribe();
      setDownloading(null);
      setDownloadProgress(null);
    }
  }

  // Typing filters the library as you go; Search (or Enter) also asks your search sites, whose
  // results are listed below the library's matches.
  function searchSites() {
    const query = filter.trim();
    if (!query) return;
    if (settings.siteProfiles.length === 0) {
      setNotice("Add a search site in Settings to search for things to download.");
      return;
    }
    setNotice(null);
    setSiteSearch((prev) => ({ query, id: (prev?.id ?? 0) + 1 }));
  }

  function onSearchTextChange(text: string) {
    setFilter(text);
    if (!text.trim()) setSiteSearch(null);
  }

  function toggleTag(tag: string) {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  }

  function handleItemUpdated(updated: MediaItem) {
    setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{view === "home" ? "Home" : "Folders"}</h1>
        {scan.scanning && (
          <span className="scan-status" role="status">
            <span className="scan-spinner" aria-hidden="true" />
            Scanning… {scan.total ? `${scan.found}/${Math.max(scan.total, scan.found)}` : scan.found > 0 ? `${scan.found} found` : ""}
          </span>
        )}
        <form
          className="page-actions"
          onSubmit={(e) => {
            e.preventDefault();
            searchSites();
          }}
        >
          <input
            className="text-input"
            type="search"
            placeholder="Search…"
            value={filter}
            onChange={(e) => onSearchTextChange(e.target.value)}
          />
          <IconButton icon="search" label="Search your sites too" className="btn-primary" type="submit" disabled={!filter.trim()} />
        </form>
      </div>
      {settings.localFolders.length === 0 && settings.networkShares.length === 0 && (
        <p className="hint">
          Nothing configured yet. Add a local folder or an SMB share in <strong>Settings</strong> — it's
          scanned automatically.
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
      {downloading && (
        <p className="hint-inline">
          Downloading… {downloadProgress != null ? `${Math.round(downloadProgress * 100)}%` : ""}
        </p>
      )}
      {view === "home" && (filter.trim() || selectedTags.length > 0) && (
        <button className="btn btn-small back-home" onClick={backToHome}>
          ‹ Home
        </button>
      )}
      {view === "home" && !filter.trim() && selectedTags.length === 0 ? (
        <CinemaHome
          items={items}
          resume={resume}
          onPlay={(item) => void open(item)}
          onDetails={setDetail}
          onShowSearch={(query) => onSearchTextChange(query)}
          onBrowseFolders={() => onNavigate("folders")}
          onViewImage={(item) => void open(item)}
          onOpenFolderOf={(song) => {
            setOpenPath(folderSegmentsForItem(song, settings));
            onNavigate("folders");
          }}
          onOpenGuide={() => onNavigate("tv")}
          onWatchChannel={setWatchingChannel}
        />
      ) : (
      <>
      <FilterBar
        items={items}
        selectedTags={selectedTags}
        onToggleTag={toggleTag}
      />
      <MediaBrowser
        items={items}
        settings={settings}
        filter={filter}
        tagFilter={selectedTags}
        onOpen={(item) => void open(item)}
        onDownload={(item) => void download(item)}
        onCopy={setCopying}
        onCast={setCasting}
        onItemUpdated={handleItemUpdated}
        onSettingsChanged={refreshSettings}
        scanning={scan.scanning}
        openPath={openPath}
        onOpenPathShown={() => setOpenPath(null)}
      />
      </>
      )}
      {detail && (
        <MediaDetailsPanel
          item={detail}
          allTags={Array.from(new Set(items.flatMap((i) => i.tags ?? []))).sort()}
          onClose={() => setDetail(null)}
          onOpen={() => {
            void open(detail);
            setDetail(null);
          }}
          onDownload={detail.source.type === "network" ? () => { void download(detail); setDetail(null); } : undefined}
          onCopy={() => { setCopying(detail); setDetail(null); }}
          onCast={() => { setCasting(detail); setDetail(null); }}
          onItemUpdated={(updated) => {
            setDetail(updated);
            handleItemUpdated(updated);
          }}
        />
      )}
      {siteSearch && <SiteSearchResults settings={settings} request={siteSearch} onOpenDownloads={onOpenDownloads} />}
      {casting && <CastDialog item={casting} onClose={() => setCasting(null)} />}
      {copying && (
        <CopyDialog
          item={copying}
          settings={settings}
          onClose={() => setCopying(null)}
          onStarted={(label) => {
            setCopying(null);
            setNotice(`Copying "${copying.name}" to ${label} — progress is on the Downloads page.`);
          }}
        />
      )}
      {watchingChannel && (
        <TvPlayer channelId={watchingChannel.id} channelName={watchingChannel.name} onClose={() => setWatchingChannel(null)} />
      )}
      {viewing && <ImageViewer images={viewing.images} start={viewing.start} onClose={() => setViewing(null)} />}
      {stream && (
        <StreamPlayer
          key={stream.item.id}
          item={stream.item}
          url={stream.url}
          onClose={() => setStream(null)}
          next={nextUp}
          onPlayNext={(item) => void open(item)}
        />
      )}
    </div>
  );
}
