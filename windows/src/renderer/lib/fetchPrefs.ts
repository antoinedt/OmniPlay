import type { FetchSources } from "../../shared/types.js";
import { ALL_FETCH_SOURCES, sourceOrder } from "../../shared/types.js";

/** The lookup sources' order and switches (Settings → Artwork and info, and Fetch's popup). */
const KEY = "fetch.sources";
const OPTIONS_KEY = "fetch.options";

export function loadSources(): FetchSources {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as FetchSources | null;
    if (s) {
      const merged = { ...ALL_FETCH_SOURCES, ...s };
      return { ...merged, order: sourceOrder(merged) };
    }
  } catch {
    // defaults
  }
  return { ...ALL_FETCH_SOURCES };
}

export function saveSources(s: FetchSources): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // not remembered; fine
  }
}

/** Force / Include subfolders, as last used in Fetch's popup. */
export function loadFetchFlags(): { force: boolean; includeSubfolders: boolean } {
  try {
    const s = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "null") as { force?: boolean; includeSubfolders?: boolean } | null;
    return { force: !!s?.force, includeSubfolders: s?.includeSubfolders !== false };
  } catch {
    return { force: false, includeSubfolders: true };
  }
}

export function saveFetchFlags(flags: { force: boolean; includeSubfolders: boolean }): void {
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(flags));
  } catch {
    // not remembered; fine
  }
}
