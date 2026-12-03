import { useEffect, useState } from "react";
import type { MediaItem } from "../../shared/types.js";

/**
 * An address the app can load a library file from (local or on a share, through the app's own
 * relay), while the component using it is shown; released after.
 */
export function useMediaUrl(item: MediaItem | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!item) return;
    let token: string | null = null;
    let gone = false;
    window.api
      .openNetworkStream(item)
      .then((s) => {
        if (gone) void window.api.closeNetworkStream(s.token);
        else {
          token = s.token;
          setUrl(s.url);
        }
      })
      .catch(() => setUrl(null));
    return () => {
      gone = true;
      if (token) void window.api.closeNetworkStream(token);
    };
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}
