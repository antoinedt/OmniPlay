import type { FetchCandidate, SearchGroup } from "../../shared/types.js";
import { artSrc } from "../lib/artwork.js";

/**
 * Fetch's results (from edit info): each search that ran, with what it found; picking one fills
 * in the artwork, year (and, for a movie or song, the title). [groups] null = still searching.
 */
export default function FetchResultsDialog({
  groups,
  onPick,
  onCancel
}: {
  groups: SearchGroup[] | null;
  onPick: (c: FetchCandidate) => void;
  onCancel: () => void;
}) {
  return (
    <div className="player-overlay" onClick={onCancel}>
      <div className="confirm-dialog fetch-results" role="dialog" aria-label="Fetch results" onClick={(e) => e.stopPropagation()}>
        <h2>Fetch results</h2>
        <div className="fetch-results-body">
          {groups == null && <p className="hint-inline">Searching…</p>}
          {groups?.length === 0 && <p className="hint-inline">No search applies to this file with the sources switched on.</p>}
          {groups?.map((g, gi) => (
            <section key={gi} className="fetch-group">
              <h3>
                {g.source} · {g.query}
              </h3>
              {g.error ? (
                <p className="fetch-group-note error">{g.error}</p>
              ) : g.results.length === 0 ? (
                <p className="fetch-group-note">Nothing found</p>
              ) : (
                <div className="fetch-candidates">
                  {g.results.map((c, ci) => (
                    <button key={ci} className="fetch-candidate" onClick={() => onPick(c)} title={[c.title, c.year].filter(Boolean).join(" · ")}>
                      <span className="fetch-candidate-art">
                        {c.artworkUrl ? <img src={artSrc(c.artworkUrl)} alt="" loading="lazy" /> : <span>No image</span>}
                      </span>
                      <span className="fetch-candidate-title">{c.title ?? c.source}</span>
                      {c.year && <span className="fetch-candidate-year">{c.year}</span>}
                    </button>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
        <div className="form-actions">
          <button className="btn" onClick={onCancel} autoFocus>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
