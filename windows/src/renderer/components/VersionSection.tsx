import { useEffect, useState } from "react";
import type { UpdateStatus } from "../../shared/types.js";

/** Only what needs saying: progress or a problem (not "you have the latest version"). */
function describe(s: UpdateStatus): string {
  switch (s.state) {
    case "downloading":
      return `Downloading ${s.latest}… ${Math.round((s.progress ?? 0) * 100)}%`;
    case "installing":
      return `Installing ${s.latest}…`;
    case "error":
      return `Couldn't check for updates: ${s.error}`;
    default:
      return "";
  }
}

/** Bottom of Settings: Open / Clear log, Update (only when a newer build is downloaded), the version. */
export default function VersionSection() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [cleared, setCleared] = useState(false);
  useEffect(() => {
    void window.api.getUpdateStatus().then(setStatus);
    return window.api.onUpdateStatus(setStatus);
  }, []);
  if (!status) return null;
  const note = describe(status);
  return (
    <section className="settings-section version-section">
      <div className="form-actions">
        <button className="btn btn-small" onClick={() => void window.api.openLog()}>
          Open log
        </button>
        <button
          className="btn btn-small"
          onClick={() => {
            void window.api.clearLog().then(() => setCleared(true));
          }}
        >
          {cleared ? "Log cleared" : "Clear log"}
        </button>
        <button
          className="btn btn-small btn-primary"
          onClick={() => void window.api.installUpdateNow()}
          disabled={status.state !== "ready"}
          title={status.state === "ready" ? `Install ${status.latest} and restart` : undefined}
        >
          Update
        </button>
      </div>
      {note && <p className="hint-inline">{note}</p>}
      <p className="hint-inline">OmniPlay version {status.current}</p>
    </section>
  );
}
