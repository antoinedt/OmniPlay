import { useEffect, useState } from "react";
import FetchOptionsDialog from "./FetchOptionsDialog.js";
import type {
  AppSettings,
  FetchSources,
  MediaItem,
  ScanProgressEvent,
} from "../../shared/types.js";
import FetchProgressDialog from "./FetchProgressDialog.js";
import LibraryFolderPicker, { itemsInFolder } from "./LibraryFolderPicker.js";

/** Settings → "Fetch" for a library folder you browse to (the whole library by default). */
/** Fetching for a folder of the library; [embedded]: shown inside "Artwork and info" (no own section). */
export default function ArtworkFetchSection({
  settings,
  embedded = false,
}: {
  settings: AppSettings;
  embedded?: boolean;
}) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [path, setPath] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [includeSubfolders, setIncludeSubfolders] = useState(true);
  const [asking, setAsking] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProgress, setShowProgress] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [byId, setById] = useState<Record<string, ScanProgressEvent>>({});

  useEffect(() => {
    let alive = true;
    const load = () =>
      void window.api.getLibraryItems().then((all) => alive && setItems(all));
    load();
    const off = window.api.onLibraryChanged(load);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const scope = itemsInFolder(items, settings, path, includeSubfolders);

  async function fetchInfo(
    force: boolean,
    sources: FetchSources,
    subfolders: boolean,
  ) {
    const ids = itemsInFolder(items, settings, path, subfolders).map(
      (i) => i.id,
    );
    setFetching(true);
    setError(null);
    setOrder([]);
    setById({});
    setShowProgress(true);
    const unsubscribe = window.api.onMetadataScanProgress((event) => {
      setOrder((prev) =>
        prev.includes(event.itemId) ? prev : [...prev, event.itemId],
      );
      setById((prev) => ({ ...prev, [event.itemId]: event }));
    });
    try {
      setItems(await window.api.scanMetadata(ids, force, undefined, sources));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      unsubscribe();
      setFetching(false);
    }
  }

  const Wrapper = embedded ? "div" : "section";
  return (
    <Wrapper className={embedded ? "fetch-embedded" : "settings-section"}>
      {!embedded && <h2>Fetch</h2>}
      <div className="form-row folder-choice">
        <span className="folder-choice-path">
          📁 {path.length === 0 ? "Whole library" : path.join(" / ")}
        </span>
        <button className="btn" onClick={() => setPicking(true)}>
          Browse…
        </button>
      </div>
      <div className="form-actions">
        <button
          className="btn btn-primary"
          onClick={() => setAsking(true)}
          disabled={fetching || scope.length === 0}
        >
          {fetching
            ? "Fetching…"
            : `Fetch (${scope.length} file${scope.length === 1 ? "" : "s"})`}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {picking && (
        <LibraryFolderPicker
          items={items}
          settings={settings}
          initialPath={path}
          onClose={() => setPicking(false)}
          onPick={(next) => {
            setPath(next);
            setPicking(false);
          }}
        />
      )}
      {asking && (
        <FetchOptionsDialog
          showForce
          showSubfolders
          onCancel={() => setAsking(false)}
          onStart={(o) => {
            setAsking(false);
            setIncludeSubfolders(o.includeSubfolders);
            void fetchInfo(o.force, o.sources, o.includeSubfolders);
          }}
        />
      )}
      {showProgress && (
        <FetchProgressDialog
          running={fetching}
          order={order}
          eventsById={byId}
          onCancel={() => window.api.cancelMetadataScan()}
          onClose={() => setShowProgress(false)}
        />
      )}
    </Wrapper>
  );
}
