import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { lookupMovie, movieNames } from "../dist-electron/main/artwork/movieInfo.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers like TMDb from { "/movie/1?language": body, "query#year": hits }. */
function fakeTmdb(pages) {
  const asked = [];
  globalThis.fetch = async (url) => {
    const p = new URL(url).searchParams;
    const path = new URL(url).pathname.replace("/3", "");
    const key = path === "/search/movie" ? p.get("query") + (p.get("year") ? `#${p.get("year")}` : "") : `${path}?${p.get("language")}`;
    asked.push(key);
    const body = path === "/search/movie" ? { results: pages[key] ?? [] } : pages[key];
    return body ? Response.json(body) : new Response("{}", { status: 404 });
  };
  return asked;
}

test("the names to search by come from the file, then the title", () => {
  const name = "La Bataille de Gaulle - J'écris ton nom (2026).mp4";
  assert.deepEqual(movieNames({ name, title: "La Bataille de Gaulle" }), ["La Bataille de Gaulle - J'écris ton nom", "La Bataille de Gaulle"]);
  assert.deepEqual(movieNames({ name, title: "Typed", titleEdited: true }), ["Typed"]);
  assert.deepEqual(movieNames({ name: "The.Movie.Name.2019.1080p.BluRay.x264-GROUP.mkv" }), ["The Movie Name"]);
  assert.deepEqual(movieNames({ name: "2001 A Space Odyssey (1968).mkv" }), ["2001 A Space Odyssey"]);
  assert.deepEqual(movieNames({ name: "1917.mkv" }), ["1917"]);
});

test("takes the exact name, fills gaps from the next language, and groups the crew's jobs", async () => {
  fakeTmdb({
    "La Bataille - Partie 2#2026": [{ id: 1, title: "La Bataille : Partie 1" }, { id: 2, title: "La Bataille : Partie 2" }],
    "/movie/2?fr-CA": {
      title: "La Bataille : Partie 2", overview: "", genres: [{ name: "Guerre" }], release_date: "2026-07-03", runtime: 160, backdrop_path: "/b.jpg",
      credits: { cast: [{ name: "A", character: "B", profile_path: "/a.jpg" }], crew: [{ name: "C", job: "Writer" }, { name: "C", job: "Director" }, { name: "D", job: "Gaffer" }] }
    },
    "/movie/2?fr": { overview: "La suite." }
  });
  assert.deepEqual(await lookupMovie(["La Bataille - Partie 2"], "2026", "key", undefined, "fr-CA"), {
    tmdbId: 2, title: "La Bataille : Partie 2", year: "2026", genres: ["Guerre"], overview: "La suite.", runtimeMinutes: 160,
    backdropUrl: "https://image.tmdb.org/t/p/w1280/b.jpg",
    cast: [{ name: "A", role: "B", photoUrl: "https://image.tmdb.org/t/p/w185/a.jpg" }],
    crew: [{ name: "C", role: "Director, Writer", photoUrl: undefined }]
  });
});

test("a video that is no known movie gets nothing", async () => {
  const asked = fakeTmdb({ "Birthday": [{ id: 5, title: "Birthday Girl" }] });
  assert.equal(await lookupMovie(["Birthday"], undefined, "key", undefined, "en-US"), null);
  assert.deepEqual(asked, ["Birthday"]);
});

test("a wrong year in the file name still finds the exact name", async () => {
  fakeTmdb({ "Heat": [{ id: 9, title: "Heat" }], "/movie/9?en-US": { overview: "Cops.", genres: [{ name: "Crime" }] } });
  assert.equal((await lookupMovie(["Heat"], "1996", "key", undefined, "en-US")).tmdbId, 9);
});
