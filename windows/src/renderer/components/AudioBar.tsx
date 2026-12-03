import {
  formatDuration,
  seekBy,
  seekTo,
  stopAudio,
  togglePlay,
  useAudio,
} from "../lib/audio.js";

/** The audio bar: what's playing (radio or a podcast episode), under every page. */
export default function AudioBar() {
  const { now } = useAudio();
  if (!now) return null;
  const pct =
    !now.live && now.durationMs > 0
      ? Math.min(100, (now.positionMs / now.durationMs) * 100)
      : 0;
  return (
    <div className="audio-bar">
      {!now.live && now.durationMs > 0 && (
        <input
          className="audio-bar-seek"
          type="range"
          min={0}
          max={now.durationMs}
          value={now.positionMs}
          onChange={(e) => seekTo(Number(e.target.value))}
          aria-label="Position"
          style={{ ["--pct" as string]: `${pct}%` }}
        />
      )}
      <div className="audio-bar-row">
        <span className="audio-bar-art">
          {now.artwork ? <img src={now.artwork} alt="" /> : "♪"}
        </span>
        <span className="audio-bar-text">
          <span className="audio-bar-title">{now.title}</span>
          <span className={now.error ? "audio-bar-sub error" : "audio-bar-sub"}>
            {now.error ??
              (now.live
                ? `${now.subtitle}${now.subtitle ? " · " : ""}Live`
                : `${now.subtitle}${now.durationMs > 0 ? ` · ${formatDuration(Math.max(0, now.durationMs - now.positionMs) / 1000)} left` : ""}`)}
          </span>
        </span>
        {!now.live && (
          <button
            className="btn btn-small"
            onClick={() => seekBy(-10000)}
            title="Back 10 seconds"
          >
            −10
          </button>
        )}
        <button
          className="btn btn-primary btn-small audio-bar-play"
          onClick={togglePlay}
          disabled={now.buffering && !now.playing && !now.error}
        >
          {now.buffering && !now.playing && !now.error
            ? "…"
            : now.playing
              ? "❚❚"
              : "▶"}
        </button>
        {!now.live && (
          <button
            className="btn btn-small"
            onClick={() => seekBy(30000)}
            title="Forward 30 seconds"
          >
            +30
          </button>
        )}
        <button className="btn btn-small" onClick={stopAudio} title="Stop">
          ✕
        </button>
      </div>
    </div>
  );
}
