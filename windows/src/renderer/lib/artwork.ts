/**
 * Where to load an item's artwork from: web images go through the app's local artwork cache
 * (downloaded once, then read from disk); anything else (a picked file, a data: URL) as is.
 */
export function artSrc(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  return /^https?:\/\//i.test(url) ? `omni-art://img/?u=${encodeURIComponent(url)}` : url;
}
