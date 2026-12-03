import { useState } from "react";
import type { FetchSources } from "../../shared/types.js";
import { DEFAULT_FRAME_AT, FETCH_SOURCE_LABELS, orderedSources, sourceOrder } from "../../shared/types.js";
import { loadFetchFlags, loadSources, saveFetchFlags, saveSources } from "../lib/fetchPrefs.js";

interface Chosen {
  sources: FetchSources;
  force: boolean;
  includeSubfolders: boolean;
}

/**
 * Asked before every Fetch: which lookups to use (in the order set in Settings), and (where it
 * applies) Force and Include subfolders. The last choice is remembered.
 */
export default function FetchOptionsDialog({
  title = "Fetch",
  showForce = false,
  showSubfolders = false,
  onStart,
  onCancel
}: {
  title?: string;
  showForce?: boolean;
  showSubfolders?: boolean;
  onStart: (options: Chosen) => void;
  onCancel: () => void;
}) {
  const [sources, setSources] = useState<FetchSources>(loadSources);
  const [flags, setFlags] = useState(loadFetchFlags);
  // Frame's time (seconds), as typed; prefilled with the last one used (10 by default).
  const [frameAt, setFrameAt] = useState(String(sources.frameAt ?? DEFAULT_FRAME_AT));
  const frameSeconds = Number(frameAt.replace(",", "."));
  const frameValid = frameAt.trim() !== "" && Number.isFinite(frameSeconds) && frameSeconds >= 0;
  function start() {
    const chosen = { ...sources, frameAt: frameValid ? frameSeconds : DEFAULT_FRAME_AT };
    saveSources(chosen);
    saveFetchFlags(flags);
    onStart({ sources: chosen, ...flags });
  }
  return (
    <div className="player-overlay" onClick={onCancel}>
      <div className="confirm-dialog" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <div className="fetch-options">
          {sourceOrder(sources).map((key) => (
            <div key={key} className="fetch-option-row">
              <label className="checkbox-label">
                <input type="checkbox" checked={sources[key]} onChange={(e) => setSources({ ...sources, [key]: e.target.checked })} />
                {FETCH_SOURCE_LABELS[key]}
              </label>
              {key === "frame" && (
                <span className="frame-at">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={frameAt}
                    disabled={!sources.frame}
                    aria-label="Seconds into the video"
                    title="Seconds into the video (10% in if the clip is shorter)"
                    className={frameValid ? "" : "invalid"}
                    onChange={(e) => setFrameAt(e.target.value)}
                  />
                  s
                </span>
              )}
            </div>
          ))}
          {(showForce || showSubfolders) && <hr />}
          {showSubfolders && (
            <label className="checkbox-label">
              <input type="checkbox" checked={flags.includeSubfolders} onChange={(e) => setFlags({ ...flags, includeSubfolders: e.target.checked })} />
              Include subfolders
            </label>
          )}
          {showForce && (
            <label className="checkbox-label">
              <input type="checkbox" checked={flags.force} onChange={(e) => setFlags({ ...flags, force: e.target.checked })} />
              Force
            </label>
          )}
        </div>
        <div className="form-actions">
          <button className="btn btn-primary" onClick={start} disabled={orderedSources(sources).length === 0 || (sources.frame && !frameValid)} autoFocus>
            Fetch
          </button>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
