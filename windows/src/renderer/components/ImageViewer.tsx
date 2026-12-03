import { useEffect, useState } from "react";
import type { MediaItem } from "../../shared/types.js";
import { useMediaUrl } from "../lib/useMediaUrl.js";

/**
 * Pictures shown in the app, full screen: ← → (or the side buttons) for the other pictures in the
 * same folder; Esc or a click on the backdrop closes.
 */
export default function ImageViewer({
  images,
  start,
  onClose,
}: {
  images: MediaItem[];
  start: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(
    Math.min(Math.max(start, 0), images.length - 1),
  );
  const item = images[index] ?? null;
  const url = useMediaUrl(item);
  const go = (delta: number) =>
    setIndex((i) => Math.min(Math.max(i + delta, 0), images.length - 1));
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [images.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!item) return null;
  return (
    <div
      className="image-viewer"
      onClick={onClose}
      role="dialog"
      aria-label={item.name}
    >
      {url ? (
        <img src={url} alt={item.name} onClick={(e) => e.stopPropagation()} />
      ) : (
        <div className="image-viewer-loading">Loading…</div>
      )}
      {index > 0 && (
        <button
          className="image-viewer-nav prev"
          aria-label="Previous"
          onClick={(e) => (e.stopPropagation(), go(-1))}
        >
          ‹
        </button>
      )}
      {index < images.length - 1 && (
        <button
          className="image-viewer-nav next"
          aria-label="Next"
          onClick={(e) => (e.stopPropagation(), go(1))}
        >
          ›
        </button>
      )}
      <button
        className="image-viewer-close"
        aria-label="Close"
        onClick={onClose}
      >
        ✕
      </button>
      <div className="image-viewer-caption">
        {item.name}
        {images.length > 1 && ` · ${index + 1}/${images.length}`}
      </div>
    </div>
  );
}
