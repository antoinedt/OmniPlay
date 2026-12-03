import { useEffect, useState } from "react";
import type {
  Podcast,
  PodcastEpisode,
  RadioStation,
} from "../../shared/types.js";
import {
  follow,
  formatDuration,
  playEpisode,
  playStation,
  toggleStation,
  unfollow,
  useAudio,
} from "../lib/audio.js";

const clean = (err: unknown) =>
  (err as Error).message.replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    "",
  );

/**
 * Audio: internet radio (search Radio Browser, star stations to keep them) and podcasts (search
 * Apple's directory or paste a feed address, follow, play episodes — each continues where it was
 * left). Playback carries on on other pages (the audio bar).
 */
export default function AudioPage() {
  const [tab, setTab] = useState<"radio" | "podcasts">(() =>
    localStorage.getItem("audio.tab") === "podcasts" ? "podcasts" : "radio",
  );
  const [open, setOpen] = useState<Podcast | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem("audio.tab", tab);
    } catch {
      // fine
    }
  }, [tab]);
  return (
    <div className="page">
      <div className="page-header">
        <h1>Audio</h1>
      </div>
      {open ? (
        <Episodes podcast={open} onBack={() => setOpen(null)} />
      ) : (
        <>
          <div className="chip-row">
            <button
              className={`chip${tab === "radio" ? " active" : ""}`}
              onClick={() => setTab("radio")}
            >
              Radio
            </button>
            <button
              className={`chip${tab === "podcasts" ? " active" : ""}`}
              onClick={() => setTab("podcasts")}
            >
              Podcasts
            </button>
          </div>
          {tab === "radio" ? <Radio /> : <Podcasts onOpen={setOpen} />}
        </>
      )}
    </div>
  );
}

function SearchBox({
  placeholder,
  busy,
  onSearch,
}: {
  placeholder: string;
  busy: boolean;
  onSearch: (q: string) => void;
}) {
  const [text, setText] = useState("");
  return (
    <form
      className="search-bar"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(text);
      }}
    >
      <input
        className="text-input"
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button
        className="btn btn-primary"
        type="submit"
        disabled={busy || !text.trim()}
      >
        {busy ? "Searching…" : "Search"}
      </button>
    </form>
  );
}

function Radio() {
  const { state } = useAudio();
  const [results, setResults] = useState<RadioStation[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function search(q: string) {
    if (!q.trim()) return setResults(null);
    setBusy(true);
    setError(null);
    try {
      setResults(await window.api.searchStations(q));
    } catch (err) {
      setError(`Search failed: ${clean(err)}`);
    } finally {
      setBusy(false);
    }
  }
  const list = results ?? state.stations;
  return (
    <>
      <SearchBox
        placeholder="Search radio stations (name, city…)"
        busy={busy}
        onSearch={(q) => void search(q)}
      />
      {error && <p className="error">{error}</p>}
      <div className="audio-list-head">
        <h3>{results ? `${results.length} stations` : "Saved stations"}</h3>
        {results && (
          <button className="btn btn-small" onClick={() => setResults(null)}>
            Saved stations
          </button>
        )}
      </div>
      {!results && state.stations.length === 0 && (
        <p className="hint">
          Search for a station and click ☆ to keep it here (and on Home).
        </p>
      )}
      <ul className="audio-list">
        {list.map((s) => {
          const saved = state.stations.some((x) => x.id === s.id);
          return (
            <li key={s.id}>
              <button className="audio-row" onClick={() => playStation(s)}>
                <span className="audio-art">
                  {s.favicon ? (
                    <img src={s.favicon} alt="" loading="lazy" />
                  ) : (
                    "📻"
                  )}
                </span>
                <span className="audio-text">
                  <span className="audio-title">{s.name}</span>
                  <span className="audio-sub">
                    {[
                      s.country,
                      s.codec,
                      s.bitrate ? `${s.bitrate} kbps` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </button>
              <button
                className="btn btn-small"
                onClick={() => toggleStation(s)}
                title={saved ? "Remove from saved" : "Save"}
              >
                {saved ? "★" : "☆"}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Podcasts({ onOpen }: { onOpen: (p: Podcast) => void }) {
  const { state } = useAudio();
  const [results, setResults] = useState<Podcast[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function search(q: string) {
    if (!q.trim()) return setResults(null);
    setBusy(true);
    setError(null);
    try {
      if (/^https?:\/\//i.test(q.trim())) {
        // A feed address: follow it straight away.
        const { podcast } = await window.api.fetchPodcastFeed(q.trim());
        follow(podcast);
        setResults(null);
      } else setResults(await window.api.searchPodcasts(q));
    } catch (err) {
      setError(
        `${/^https?:/i.test(q.trim()) ? "Couldn't read that feed" : "Search failed"}: ${clean(err)}`,
      );
    } finally {
      setBusy(false);
    }
  }
  const list = results ?? state.podcasts;
  return (
    <>
      <SearchBox
        placeholder="Search podcasts, or paste a feed address"
        busy={busy}
        onSearch={(q) => void search(q)}
      />
      {error && <p className="error">{error}</p>}
      <div className="audio-list-head">
        <h3>{results ? `${results.length} podcasts` : "Your podcasts"}</h3>
        {results && (
          <button className="btn btn-small" onClick={() => setResults(null)}>
            Your podcasts
          </button>
        )}
      </div>
      {!results && state.podcasts.length === 0 && (
        <p className="hint">
          Search for a podcast (or paste its feed address) and follow it.
        </p>
      )}
      <ul className="audio-list">
        {list.map((p) => {
          const followed = state.podcasts.some((x) => x.feedUrl === p.feedUrl);
          return (
            <li key={p.feedUrl}>
              <button className="audio-row" onClick={() => onOpen(p)}>
                <span className="audio-art">
                  {p.artwork ? (
                    <img src={p.artwork} alt="" loading="lazy" />
                  ) : (
                    "🎙"
                  )}
                </span>
                <span className="audio-text">
                  <span className="audio-title">{p.title}</span>
                  {p.author && <span className="audio-sub">{p.author}</span>}
                </span>
              </button>
              {results && (
                <button
                  className="btn btn-small"
                  onClick={() => (followed ? unfollow(p.feedUrl) : follow(p))}
                >
                  {followed ? "Following" : "Follow"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Episodes({
  podcast,
  onBack,
}: {
  podcast: Podcast;
  onBack: () => void;
}) {
  const { state } = useAudio();
  const [episodes, setEpisodes] = useState<PodcastEpisode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    window.api
      .fetchPodcastFeed(podcast.feedUrl)
      .then(({ podcast: fresh, episodes: eps }) => {
        if (gone) return;
        setEpisodes(eps);
        // Keeps the followed copy's title/artwork up to date.
        if (state.podcasts.some((p) => p.feedUrl === podcast.feedUrl))
          follow(fresh);
      })
      .catch(
        (err) => !gone && setError(`Couldn't load the episodes: ${clean(err)}`),
      );
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [podcast.feedUrl]);
  const followed = state.podcasts.some((p) => p.feedUrl === podcast.feedUrl);
  return (
    <>
      <div className="audio-podcast-head">
        <button className="btn btn-small" onClick={onBack}>
          ‹ Back
        </button>
        <span className="audio-art large">
          {podcast.artwork ? <img src={podcast.artwork} alt="" /> : "🎙"}
        </span>
        <span className="audio-text">
          <span className="audio-title">{podcast.title}</span>
          {podcast.author && (
            <span className="audio-sub">{podcast.author}</span>
          )}
        </span>
        <button
          className="btn"
          onClick={() =>
            followed ? unfollow(podcast.feedUrl) : follow(podcast)
          }
        >
          {followed ? "Unfollow" : "Follow"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!episodes && !error && <p className="hint">Loading episodes…</p>}
      <ul className="audio-list">
        {episodes?.map((ep) => {
          const p = state.progress.find((x) => x.episode.id === ep.id);
          const status = p?.finished
            ? "Played"
            : p && p.positionMs > 15000
              ? `${formatDuration(Math.max(0, p.durationMs - p.positionMs) / 1000)} left`
              : null;
          return (
            <li key={ep.id}>
              <button className="audio-row" onClick={() => playEpisode(ep)}>
                <span className="audio-text">
                  <span className="audio-title">{ep.title}</span>
                  <span className="audio-sub">
                    {[
                      ep.published
                        ? new Date(ep.published).toLocaleDateString()
                        : null,
                      ep.durationSec ? formatDuration(ep.durationSec) : null,
                      status,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {p && !p.finished && p.durationMs > 0 && (
                    <span className="audio-progress">
                      <i
                        style={{
                          width: `${Math.min(100, (p.positionMs / p.durationMs) * 100)}%`,
                        }}
                      />
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
