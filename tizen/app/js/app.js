/**
 * OmniPlay — Tizen (Samsung TV) build: local browse + play only.
 *
 * Finds video/audio two ways: first the TV's own media index (tizen.content.find — internal
 * storage plus attached USB drives, the same idea as the Android app's zero-config MediaStore
 * mode), and, if that's unavailable or comes back empty, by walking any mounted USB drive's
 * folders directly (tizen.filesystem). Plays files in a native <video>/<audio> element.
 * No network shares (Tizen web apps have no raw socket access, so SMB isn't reachable), no site
 * search, no artwork lookup.
 *
 * Written as plain ES5 (no bundler, no arrow functions, no optional chaining / ??, callbacks
 * rather than async/await) so it runs on Samsung TVs back to 2017 (Tizen 3.0), not just
 * recent ones.
 */
(function () {
  var VIDEO_EXTENSIONS = ["mp4", "mkv", "avi", "mov", "webm", "m4v", "wmv", "flv", "mpg", "mpeg", "ts", "m2ts"];
  var AUDIO_EXTENSIONS = ["mp3", "flac", "wav", "m4a", "ogg", "aac", "wma", "opus"];
  var MAX_FOLDER_DEPTH = 8;

  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009,
    PLAY_PAUSE: 10252, PLAY: 415, PAUSE: 19, STOP: 413, FAST_FORWARD: 417, REWIND: 412
  };
  var DIRECTIONS = {};
  DIRECTIONS[KEY.LEFT] = "left";
  DIRECTIONS[KEY.UP] = "up";
  DIRECTIONS[KEY.RIGHT] = "right";
  DIRECTIONS[KEY.DOWN] = "down";

  var allItems = { video: [], audio: [] };
  var loadErrors = { video: "", audio: "" };
  var currentKind = "video";
  var lastFocusedId = null;

  var libraryView = document.getElementById("library-view");
  var playerView = document.getElementById("player-view");
  var grid = document.getElementById("grid");
  var header = libraryView.querySelector(".app-header");
  var statusEl = document.getElementById("status");
  var videoPlayer = document.getElementById("video-player");
  var audioPlayer = document.getElementById("audio-player");
  var nowPlaying = document.getElementById("now-playing");
  var backButton = document.getElementById("back-button");

  function setStatus(text) {
    statusEl.textContent = text || "";
    statusEl.style.display = text ? "block" : "none";
  }

  function errorText(err) {
    if (!err) return "";
    return err.message || err.name || String(err);
  }

  function formatDuration(ms) {
    if (!ms || ms <= 0) return "";
    var totalSeconds = Math.round(ms / 1000);
    var h = Math.floor(totalSeconds / 3600);
    var m = Math.floor((totalSeconds % 3600) / 60);
    var s = totalSeconds % 60;
    var mm = h > 0 && m < 10 ? "0" + m : String(m);
    var ss = s < 10 ? "0" + s : String(s);
    return h > 0 ? h + ":" + mm + ":" + ss : mm + ":" + ss;
  }

  function kindOf(filename) {
    var match = /\.([^.]+)$/.exec(filename);
    if (!match) return null;
    var ext = match[1].toLowerCase();
    if (VIDEO_EXTENSIONS.indexOf(ext) >= 0) return "video";
    if (AUDIO_EXTENSIONS.indexOf(ext) >= 0) return "audio";
    return null;
  }

  // The TV indexer's own "title" is often just the filename again (or empty) for files with no
  // embedded tags, so only trust it when it's clearly real metadata; otherwise clean up the
  // filename ourselves.
  function makeItem(kind, id, name, tagTitle, uri, thumbnail, duration) {
    var title;
    var year = "";
    if (tagTitle && tagTitle !== name && tagTitle !== name.replace(/\.[^.]+$/, "")) {
      title = tagTitle;
    } else {
      var guessed = guessTitle(name);
      title = guessed.title;
      year = guessed.year || "";
    }
    return {
      id: id,
      kind: kind,
      name: name,
      title: title,
      year: year,
      uri: uri,
      thumbnail: thumbnail || "",
      duration: duration || 0
    };
  }

  function byTitle(a, b) {
    var x = a.title.toLowerCase();
    var y = b.title.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }

  // --- Source 1: the TV's media index ---------------------------------------------------

  function fromContentIndex(onDone) {
    if (!tizen.content || !tizen.content.find) {
      onDone("media index not available on this TV", { video: [], audio: [] }, { video: "", audio: "" });
      return;
    }
    var found = { video: [], audio: [] };
    var errors = { video: "", audio: "" };
    var pending = 2;

    function load(type, kind) {
      function finish() {
        pending -= 1;
        if (pending === 0) onDone(null, found, errors);
      }
      try {
        tizen.content.find(
          function (contents) {
            found[kind] = contents.map(function (c) {
              var thumb = c.thumbnailURIs && c.thumbnailURIs.length ? c.thumbnailURIs[0] : "";
              return makeItem(kind, c.id, c.name || "", c.title || "", c.contentURI, thumb, c.duration);
            });
            finish();
          },
          function (err) {
            errors[kind] = errorText(err);
            finish();
          },
          null,
          new tizen.AttributeFilter("type", "EXACTLY", type)
        );
      } catch (e) {
        errors[kind] = errorText(e);
        finish();
      }
    }

    load("VIDEO", "video");
    load("AUDIO", "audio");
  }

  // --- Source 2: walk mounted USB drives directly -----------------------------------------

  function fromUsbDrives(onDone) {
    var found = { video: [], audio: [] };
    if (!tizen.filesystem || !tizen.filesystem.listStorages) {
      onDone("file access not available on this TV", found);
      return;
    }
    var pending = 0;
    var finished = false;

    function settle() {
      pending -= 1;
      if (pending === 0 && !finished) {
        finished = true;
        onDone(null, found);
      }
    }

    function walk(dir, depth) {
      pending += 1;
      dir.listFiles(
        function (files) {
          for (var i = 0; i < files.length; i++) {
            var f = files[i];
            if (!f.name || f.name.charAt(0) === ".") continue;
            if (f.isDirectory) {
              if (depth < MAX_FOLDER_DEPTH) walk(f, depth + 1);
              continue;
            }
            var kind = kindOf(f.name);
            if (!kind) continue;
            found[kind].push(makeItem(kind, f.fullPath, f.name, "", f.toURI(), "", 0));
          }
          setStatus("Scanning… " + (found.video.length + found.audio.length) + " found");
          settle();
        },
        function () { settle(); }
      );
    }

    try {
      tizen.filesystem.listStorages(
        function (storages) {
          var roots = storages.filter(function (s) {
            return s.type === "EXTERNAL" && s.state === "MOUNTED";
          });
          if (!roots.length) {
            onDone(null, found);
            return;
          }
          roots.forEach(function (storage) {
            pending += 1;
            tizen.filesystem.resolve(
              storage.label,
              function (dir) {
                walk(dir, 0);
                settle();
              },
              function () { settle(); },
              "r"
            );
          });
        },
        function (err) { onDone(errorText(err), found); }
      );
    } catch (e) {
      onDone(errorText(e), found);
    }
  }

  function loadLibrary() {
    if (!window.tizen) {
      setStatus("This app needs to run on a Samsung TV (the tizen API isn't available here).");
      return;
    }
    setStatus("Loading your media…");

    fromContentIndex(function (indexUnavailable, indexed, indexErrors) {
      var indexedCount = indexed.video.length + indexed.audio.length;
      if (indexedCount > 0) {
        allItems = indexed;
        loadErrors = indexErrors;
        allItems.video.sort(byTitle);
        allItems.audio.sort(byTitle);
        render();
        return;
      }
      // Nothing from the index (unavailable, refused, or just hasn't indexed the drive):
      // look on the USB drives ourselves before giving up.
      fromUsbDrives(function (scanError, scanned) {
        allItems = scanned;
        allItems.video.sort(byTitle);
        allItems.audio.sort(byTitle);
        if (scanned.video.length + scanned.audio.length > 0) {
          loadErrors = { video: "", audio: "" };
        } else {
          var reason = indexUnavailable || scanError || "";
          loadErrors = {
            video: indexErrors.video || reason,
            audio: indexErrors.audio || reason
          };
        }
        render();
      });
    });
  }

  // --- Rendering -----------------------------------------------------------------------

  function createCard(item, idPrefix, sub) {
    var card = document.createElement("button");
    card.className = "card";
    card.id = (idPrefix || "item-") + item.id;

    var art = document.createElement("div");
    art.className = "card-art " + item.kind;
    if (item.thumbnail) {
      var img = document.createElement("img");
      img.src = item.thumbnail;
      img.alt = "";
      img.onerror = function () {
        if (img.parentNode) img.parentNode.removeChild(img);
      };
      art.appendChild(img);
    }
    // Cinema: a muted color per title when the TV has no thumbnail, and how far you got.
    if (!item.thumbnail && item.kind === "video") {
      var hue = 0;
      for (var i = 0; i < item.title.length; i++) hue = (hue * 31 + item.title.charCodeAt(i)) % 360;
      art.style.background = "linear-gradient(160deg, hsl(" + hue + ",32%,30%), hsl(" + ((hue + 30) % 360) + ",40%,9%))";
    }
    var saved = resumeStore()[item.uri];
    if (saved && saved.duration) {
      var bar = document.createElement("span");
      bar.className = "card-progress";
      var fill = document.createElement("i");
      fill.style.width = Math.max(3, Math.min(100, saved.position / saved.duration * 100)) + "%";
      bar.appendChild(fill);
      art.appendChild(bar);
    }
    card.appendChild(art);

    var title = document.createElement("div");
    title.className = "card-title";
    title.textContent = item.title;
    card.appendChild(title);

    var metaParts = [];
    if (sub) metaParts.push(sub);
    if (item.year) metaParts.push(item.year);
    var dur = formatDuration(item.duration);
    if (dur) metaParts.push(dur);
    if (metaParts.length) {
      var meta = document.createElement("div");
      meta.className = "card-meta";
      meta.textContent = metaParts.join(" · ");
      card.appendChild(meta);
    }

    card.addEventListener("click", function () { play(item, card.id); });
    return card;
  }

  function render() {
    var items = allItems[currentKind];
    grid.innerHTML = "";
    if (loadErrors[currentKind] && !items.length) {
      setStatus("Couldn't read your " + currentKind + " files: " + loadErrors[currentKind]);
    } else if (!items.length) {
      setStatus(
        currentKind === "video"
          ? "No videos found. Plug in a USB drive with video files, then reopen the app."
          : "No audio found. Plug in a USB drive with music, then reopen the app."
      );
    } else {
      setStatus("");
    }
    if (!items.length) return;

    var fragment = document.createDocumentFragment();
    function heading(text) {
      var h = document.createElement("div");
      h.className = "grid-heading";
      h.textContent = text;
      fragment.appendChild(h);
    }
    // Videos: Continue watching and Next up first, like the other apps' Home.
    if (currentKind === "video") {
      var store = resumeStore();
      var continuing = items.filter(function (i) { return store[i.uri]; })
        .sort(function (a, b) { return (store[b.uri].at || 0) - (store[a.uri].at || 0); });
      var nextUp = nextUpItems(items, continuing);
      if (continuing.length) {
        heading("Continue watching");
        continuing.forEach(function (item) { fragment.appendChild(createCard(item, "cont-")); });
      }
      if (nextUp.length) {
        heading("Next up");
        nextUp.forEach(function (item) { fragment.appendChild(createCard(item, "next-", "Next episode")); });
      }
      if (continuing.length || nextUp.length) heading("All videos");
    }
    items.forEach(function (item) { fragment.appendChild(createCard(item)); });
    grid.appendChild(fragment);

    var restore = lastFocusedId && document.getElementById(lastFocusedId);
    (restore || grid.querySelector("button")).focus();
  }

  function selectKind(kind) {
    var tabs = document.querySelectorAll(".tab");
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].getAttribute("data-kind") === kind) tabs[i].classList.add("active");
      else tabs[i].classList.remove("active");
    }
    // The TV tab (the provider's guide) replaces the media grid while it's selected.
    if (kind === "tv") {
      grid.classList.add("hidden");
      setStatus("");
      TvTab.show();
      return;
    }
    TvTab.hide();
    grid.classList.remove("hidden");
    currentKind = kind;
    lastFocusedId = null;
    grid.scrollTop = 0;
    render();
  }

  // --- Playback ------------------------------------------------------------------------

  function isPlayerOpen() {
    return !playerView.classList.contains("hidden");
  }

  function activePlayer() {
    return videoPlayer.classList.contains("hidden") ? audioPlayer : videoPlayer;
  }

  // --- Resume -----------------------------------------------------------------------------
  // Where each file was left off (per TV, in localStorage), plus — when the drive was last used
  // with the PC/phone app, which keep it in "<file>.metadata.json" next to the file — that
  // position too, whichever is newer. Not kept for the first 30 s or the last 5%.
  var RESUME_KEY = "omniplay.resume";
  var resumeTimer = null;
  var playingItem = null;

  function resumeStore() {
    try { return JSON.parse(localStorage.getItem(RESUME_KEY) || "{}"); } catch (e) { return {}; }
  }

  function saveResume(item, player, ended) {
    if (!item) return;
    var store = resumeStore();
    var pos = Math.floor((player.currentTime || 0) * 1000);
    var dur = isFinite(player.duration) ? player.duration * 1000 : 0;
    if (ended || pos < 30000 || (dur > 0 && pos >= dur * 0.95)) delete store[item.uri];
    else store[item.uri] = { position: pos, at: Date.now(), duration: dur };
    try { localStorage.setItem(RESUME_KEY, JSON.stringify(store)); } catch (e) {}
  }

  function readSidecarResume(item, callback) {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", item.uri + ".metadata.json", true);
      xhr.timeout = 2000;
      xhr.onload = function () {
        try {
          var m = JSON.parse(xhr.responseText);
          callback(m && m.resumePositionMs ? { position: m.resumePositionMs, at: m.resumeUpdatedAt || 0 } : null);
        } catch (e) { callback(null); }
      };
      xhr.onerror = xhr.ontimeout = function () { callback(null); };
      xhr.send();
    } catch (e) { callback(null); }
  }

  function applyResume(item, player) {
    var local = resumeStore()[item.uri] || null;
    readSidecarResume(item, function (shared) {
      var best = local;
      if (shared && (!best || shared.at > best.at)) best = shared;
      if (!best || playingItem !== item) return;
      var seek = function () { player.currentTime = best.position / 1000; };
      if (player.readyState >= 1) seek();
      else player.addEventListener("loadedmetadata", seek, { once: true });
      setStatusOnPlayer("Resumed at " + formatDuration(best.position));
    });
  }

  function setStatusOnPlayer(text) {
    var base = playingItem ? playingItem.title : "";
    nowPlaying.textContent = base + "  ·  " + text;
    setTimeout(function () { if (playingItem) nowPlaying.textContent = playingItem.title; }, 6000);
  }

  // --- Subtitles ------------------------------------------------------------------------
  // Subtitle files next to the video (or in a "Subs" folder, see subtitles.js) are read from the
  // drive and drawn over the video by the app. The Subtitles button in the player's header cycles
  // Off → each file; the language chosen is picked again for the next video.
  var SUBTITLE_PREF_KEY = "omniplay.subtitles";
  var subtitleButton = document.getElementById("subtitle-button");
  var subtitleText = document.getElementById("subtitle-text");
  var subtitleTracks = [];
  var subtitleIndex = -1;
  var subtitleTimer = null;
  var subtitleShown = "";
  var subtitleRequest = 0;

  function resetSubtitles() {
    subtitleRequest += 1;
    subtitleTracks = [];
    showSubtitle(-1);
    subtitleButton.classList.add("hidden");
  }

  function showSubtitle(index) {
    subtitleIndex = index;
    clearInterval(subtitleTimer);
    subtitleShown = "";
    subtitleText.innerHTML = "";
    subtitleText.classList.add("hidden");
    var track = subtitleTracks[index];
    subtitleButton.textContent = "Subtitles: " + (track ? track.label : "Off");
    if (!track) return;
    subtitleTimer = setInterval(function () {
      var html = Subtitles.htmlAt(track.cues, activePlayer().currentTime);
      if (html === subtitleShown) return;
      subtitleShown = html;
      subtitleText.innerHTML = html ? "<span>" + html + "</span>" : "";
      subtitleText.classList.toggle("hidden", !html);
    }, 100);
  }

  function nextSubtitle() {
    var next = subtitleIndex + 1 >= subtitleTracks.length ? -1 : subtitleIndex + 1;
    showSubtitle(next);
    var track = subtitleTracks[next];
    try { localStorage.setItem(SUBTITLE_PREF_KEY, track ? track.language || track.label : "off"); } catch (e) { /* not remembered */ }
  }

  function preferredSubtitle() {
    var pref = null;
    try { pref = localStorage.getItem(SUBTITLE_PREF_KEY); } catch (e) { /* none */ }
    if (!pref || pref === "off") return -1;
    var best = -1;
    subtitleTracks.forEach(function (t, i) {
      if ((t.language || t.label) !== pref) return;
      // Full subtitles over "Forced" (signs only) when both are there.
      if (best < 0 || (/forced/i.test(subtitleTracks[best].label) && !/forced/i.test(t.label))) best = i;
    });
    return best;
  }

  /** A file's text: UTF-8, or ISO-8859-1 when it isn't (older .srt files often aren't). */
  function readText(file, done) {
    function read(encoding, cb) {
      try {
        if (file.readAsText) {
          file.readAsText(cb, function () { cb(null); }, encoding);
        } else {
          var handle = tizen.filesystem.openFile(file.fullPath, "r");
          var text = handle.readString(null, encoding);
          handle.close();
          cb(text);
        }
      } catch (e) {
        cb(null);
      }
    }
    read("UTF-8", function (text) {
      if (text === null || text.indexOf("\uFFFD") < 0) done(text);
      else read("ISO-8859-1", function (latin) { done(latin === null ? text : latin); });
    });
  }

  function loadSubtitles(item) {
    resetSubtitles();
    var request = subtitleRequest;
    if (item.kind !== "video" || !window.tizen || !tizen.filesystem || !item.uri) return;
    var dirUri = item.uri.slice(0, item.uri.lastIndexOf("/"));
    var folders = {};
    function list(rel, cb) {
      function listDir(dir) {
        try {
          dir.listFiles(function (files) {
            cb(files.map(function (f) {
              if (f.isDirectory) folders[(rel ? rel + "/" : "") + f.name] = f;
              return { name: f.name, isDirectory: f.isDirectory, size: f.isDirectory ? null : f.fileSize, file: f };
            }));
          }, function () { cb(null); });
        } catch (e) {
          cb(null);
        }
      }
      if (rel === "") {
        try {
          tizen.filesystem.resolve(dirUri, listDir, function () { cb(null); }, "r");
        } catch (e) {
          cb(null);
        }
      } else if (folders[rel]) {
        listDir(folders[rel]);
      } else {
        cb(null);
      }
    }
    Subtitles.find(item.name, list, function (files) {
      var tracks = [];
      var i = 0;
      (function next() {
        if (request !== subtitleRequest) return;
        if (i >= files.length) {
          if (!tracks.length) return;
          subtitleTracks = tracks;
          subtitleButton.classList.remove("hidden");
          showSubtitle(preferredSubtitle());
          return;
        }
        var f = files[i++];
        readText(f.file, function (text) {
          var cues = text ? Subtitles.parse(text, f.extension) : [];
          if (cues.length) tracks.push({ label: f.label, language: f.language, cues: cues });
          next();
        });
      })();
    });
  }

  function play(item, cardId) {
    hideUpNext();
    lastFocusedId = cardId || "item-" + item.id;
    playingItem = item;
    var player = item.kind === "video" ? videoPlayer : audioPlayer;
    var other = item.kind === "video" ? audioPlayer : videoPlayer;
    other.classList.add("hidden");
    player.classList.remove("hidden");

    nowPlaying.textContent = item.title;
    player.src = item.uri;
    libraryView.classList.add("hidden");
    playerView.classList.remove("hidden");
    var started = player.play();
    if (started && started.catch) started.catch(function () {});
    player.focus();
    applyResume(item, player);
    loadSubtitles(item);
    clearInterval(resumeTimer);
    resumeTimer = setInterval(function () { saveResume(item, player, false); }, 5000);
    player.onended = function () {
      saveResume(item, player, true);
      markFinished(item);
      var next = item.kind === "video" ? nextEpisode(item) : null;
      if (next) showUpNext(next);
    };
  }

  function stopPlayback() {
    hideUpNext();
    clearInterval(resumeTimer);
    // Closed in the credits (last 5%): counts as watched too.
    var p0 = activePlayer();
    if (playingItem && !p0.ended && isFinite(p0.duration) && p0.duration > 0 && p0.currentTime >= p0.duration * 0.95) markFinished(playingItem);
    if (playingItem) saveResume(playingItem, activePlayer(), activePlayer().ended);
    playingItem = null;
    resetSubtitles();
    [videoPlayer, audioPlayer].forEach(function (p) {
      p.pause();
      p.removeAttribute("src");
      p.load();
      p.classList.add("hidden");
    });
    playerView.classList.add("hidden");
    libraryView.classList.remove("hidden");
    render();
    var restore = lastFocusedId && document.getElementById(lastFocusedId);
    if (restore) restore.focus();
  }

  function togglePlay() {
    var p = activePlayer();
    if (p.paused) p.play();
    else p.pause();
  }

  function seekBy(seconds) {
    var p = activePlayer();
    if (!isFinite(p.duration)) return;
    p.currentTime = Math.max(0, Math.min(p.duration, p.currentTime + seconds));
  }

  function exitApp() {
    try {
      tizen.application.getCurrentApplication().exit();
    } catch (e) {
      // Not on a TV (e.g. a desktop browser preview) — nothing to exit.
    }
  }

  // --- Next episode ----------------------------------------------------------------------
  // When an episode ends, the next one (same show, next number, else a later season's first)
  // starts after a 10 s countdown — Play now / Cancel. Episodes watched to the end are remembered
  // for the Video tab's "Next up" row.
  var EPISODE = /^(.*?)[\s._-]+S(\d{1,2})[\s._-]?E(\d{1,3})/i;
  var FINISHED_KEY = "omniplay.finished";
  var upNext = document.getElementById("up-next");
  var upNextTitle = document.getElementById("up-next-title");
  var upNextCount = document.getElementById("up-next-count");
  var upNextTimer = null;
  var upNextItem = null;

  function episodeOf(name) {
    var m = EPISODE.exec(name);
    if (!m) return null;
    var show = m[1].replace(/[._]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    return show ? { show: show, season: Number(m[2]), episode: Number(m[3]) } : null;
  }

  function nextAfter(name, items) {
    var ep = episodeOf(name);
    if (!ep) return null;
    var best = null;
    var bestEp = null;
    items.forEach(function (i) {
      var e = episodeOf(i.name);
      if (!e || e.show !== ep.show) return;
      if (!(e.season > ep.season || (e.season === ep.season && e.episode > ep.episode))) return;
      if (!bestEp || e.season < bestEp.season || (e.season === bestEp.season && e.episode < bestEp.episode)) {
        best = i;
        bestEp = e;
      }
    });
    return best;
  }

  function nextEpisode(item) {
    return nextAfter(item.name, allItems.video);
  }

  function finishedList() {
    try { return JSON.parse(localStorage.getItem(FINISHED_KEY) || "[]"); } catch (e) { return []; }
  }

  function markFinished(item) {
    if (!episodeOf(item.name)) return;
    var list = finishedList().filter(function (f) { return f.name !== item.name; });
    list.unshift({ name: item.name, at: Date.now() });
    try { localStorage.setItem(FINISHED_KEY, JSON.stringify(list.slice(0, 40))); } catch (e) {}
  }

  function nextUpItems(items, continuing) {
    var shows = {};
    var started = {};
    continuing.forEach(function (i) { started[i.uri] = true; });
    var out = [];
    finishedList().forEach(function (f) {
      var ep = episodeOf(f.name);
      if (!ep || shows[ep.show]) return;
      shows[ep.show] = true;
      var next = nextAfter(f.name, items);
      if (next && !started[next.uri]) out.push(next);
    });
    return out;
  }

  function upNextShown() {
    return upNext && !upNext.classList.contains("hidden");
  }

  function showUpNext(next) {
    upNextItem = next;
    var seconds = 10;
    upNextTitle.textContent = next.title;
    upNextCount.textContent = "UP NEXT · " + seconds + "s";
    upNext.classList.remove("hidden");
    document.getElementById("up-next-play").focus();
    clearInterval(upNextTimer);
    upNextTimer = setInterval(function () {
      seconds -= 1;
      upNextCount.textContent = "UP NEXT · " + seconds + "s";
      if (seconds <= 0) play(upNextItem);
    }, 1000);
  }

  function hideUpNext() {
    clearInterval(upNextTimer);
    if (upNext) upNext.classList.add("hidden");
  }

  function cancelUpNext() {
    hideUpNext();
    backButton.focus();
  }

  document.getElementById("up-next-play").addEventListener("click", function () { if (upNextItem) play(upNextItem); });
  document.getElementById("up-next-cancel").addEventListener("click", cancelUpNext);

  // --- Remote control ------------------------------------------------------------------

  // Moves focus to the nearest visible focusable element in the pressed direction, by on-screen
  // position — so it works the same for the tab row, any number of grid columns, and the player
  // header, without hard-coding a layout. Samsung's TV browser doesn't reliably do this on its own.
  function moveFocus(direction) {
    var root = isPlayerOpen() ? playerView : libraryView;
    var candidates = root.querySelectorAll("button, video:not(.hidden), audio:not(.hidden)");
    var current = document.activeElement;
    if (!current || !root.contains(current) || current === document.body) {
      if (candidates.length) candidates[0].focus();
      return;
    }
    var from = current.getBoundingClientRect();
    var fx = from.left + from.width / 2;
    var fy = from.top + from.height / 2;
    var best = null;
    var bestScore = Infinity;
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el === current) continue;
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      var dx = r.left + r.width / 2 - fx;
      var dy = r.top + r.height / 2 - fy;
      var primary, secondary;
      if (direction === "left") { primary = -dx; secondary = dy; }
      else if (direction === "right") { primary = dx; secondary = dy; }
      else if (direction === "up") { primary = -dy; secondary = dx; }
      else { primary = dy; secondary = dx; }
      if (primary <= 1) continue;
      var score = primary + Math.abs(secondary) * 2;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    // Moving between the tab row and the grid: "nearest" would mean nearest to the center of the
    // control you're leaving, so Down from a tab landed on the second tile. Down from the tabs
    // always lands on the first tile, and Up from the grid lands on the tab that's selected.
    if (direction === "down" && header.contains(current) && TvTab.isActive()) {
      best = TvTab.firstFocusable() || best;
    } else if (best && direction === "down" && header.contains(current) && grid.contains(best)) {
      best = grid.querySelector("button");
    } else if (best && direction === "up" && grid.contains(current) && header.contains(best)) {
      best = header.querySelector(".tab.active") || best;
    }
    if (best) {
      best.focus();
      if (best.scrollIntoView) best.scrollIntoView(false);
    }
  }

  // Media keys aren't delivered to a Tizen web app at all unless registered first.
  function registerMediaKeys() {
    if (!window.tizen || !tizen.tvinputdevice) return;
    ["MediaPlayPause", "MediaPlay", "MediaPause", "MediaStop", "MediaFastForward", "MediaRewind"]
      .forEach(function (name) {
        try {
          tizen.tvinputdevice.registerKey(name);
        } catch (e) {
          // Key not on this remote — the on-screen controls still work.
        }
      });
  }

  document.addEventListener("keydown", function (e) {
    var code = e.keyCode;

    // Remote "Return" closes the player if it's open, otherwise exits the app — without this
    // handler Return does nothing at all on a Tizen web app.
    // The TV tab handles its own keys (guide navigation, details, Return back to the tabs).
    if (!isPlayerOpen() && TvTab.isActive() && TvTab.handleKey(code, KEY, header)) {
      e.preventDefault();
      return;
    }

    if (code === KEY.BACK) {
      e.preventDefault();
      if (upNextShown()) cancelUpNext();
      else if (isPlayerOpen()) stopPlayback();
      else exitApp();
      return;
    }

    if (isPlayerOpen()) {
      var onMedia = document.activeElement === activePlayer();
      if (code === KEY.PLAY_PAUSE || (code === KEY.ENTER && onMedia)) { e.preventDefault(); togglePlay(); return; }
      if (code === KEY.PLAY) { e.preventDefault(); activePlayer().play(); return; }
      if (code === KEY.PAUSE) { e.preventDefault(); activePlayer().pause(); return; }
      if (code === KEY.STOP) { e.preventDefault(); stopPlayback(); return; }
      if (code === KEY.FAST_FORWARD || (code === KEY.RIGHT && onMedia)) { e.preventDefault(); seekBy(10); return; }
      if (code === KEY.REWIND || (code === KEY.LEFT && onMedia)) { e.preventDefault(); seekBy(-10); return; }
    }

    var direction = DIRECTIONS[code];
    if (direction) {
      e.preventDefault();
      moveFocus(direction);
    }
  });

  document.getElementById("tab-video").addEventListener("click", function () { selectKind("video"); });
  document.getElementById("tab-audio").addEventListener("click", function () { selectKind("audio"); });
  document.getElementById("tab-tv").addEventListener("click", function () { selectKind("tv"); });
  backButton.addEventListener("click", stopPlayback);
  subtitleButton.addEventListener("click", nextSubtitle);
  [videoPlayer, audioPlayer].forEach(function (p) {
    p.addEventListener("error", function () {
      if (!p.getAttribute("src")) return;
      nowPlaying.textContent = nowPlaying.textContent + " — this TV can't play this file";
    });
  });

  window.addEventListener("load", function () {
    registerMediaKeys();
    loadLibrary();
  });
})();
