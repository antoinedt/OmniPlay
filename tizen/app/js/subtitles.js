/**
 * External subtitle files for a video: which files next to it (or in a subfolder such as "Subs/")
 * belong to it, what to call them, and reading SRT / WebVTT / ASS / SSA into timed cues that the
 * player draws itself (the TV's <video> element support for <track> varies by model year).
 * Same rules as the desktop app's shared/subtitles.ts and the Android app's SubtitleMatch.kt.
 *
 * Plain ES5 with callbacks, like the rest of the app.
 */
var Subtitles = (function () {
  var EXTENSIONS = ["srt", "vtt", "ass", "ssa"];
  var VIDEO_EXTENSIONS = ["mp4", "mkv", "avi", "mov", "webm", "m4v", "wmv", "flv", "mpg", "mpeg", "ts", "m2ts"];
  var MAX_BYTES = 5 * 1024 * 1024;
  var MAX_DEPTH = 2;
  var MAX_FOLDERS = 40;

  var LANGUAGES = [
    ["en", "English", ["en", "eng", "english", "anglais"]],
    ["fr", "French", ["fr", "fre", "fra", "french", "francais", "français", "vf", "vff", "vfq", "vostfr", "fr-ca", "frc"]],
    ["es", "Spanish", ["es", "spa", "esp", "spanish", "espanol", "español", "castellano", "latino"]],
    ["de", "German", ["de", "ger", "deu", "german", "deutsch"]],
    ["it", "Italian", ["ita", "italian", "italiano"]],
    ["pt", "Portuguese", ["pt", "por", "portuguese", "portugues", "português", "pt-br", "ptbr", "pob", "brazilian"]],
    ["nl", "Dutch", ["nl", "dut", "nld", "dutch", "nederlands"]],
    ["ja", "Japanese", ["ja", "jpn", "jap", "japanese"]],
    ["zh", "Chinese", ["zh", "chi", "zho", "chs", "cht", "chinese"]],
    ["ko", "Korean", ["ko", "kor", "korean"]],
    ["ru", "Russian", ["ru", "rus", "russian"]],
    ["ar", "Arabic", ["ar", "ara", "arabic"]],
    ["pl", "Polish", ["pl", "pol", "polish"]],
    ["sv", "Swedish", ["sv", "swe", "swedish"]],
    ["da", "Danish", ["da", "dan", "danish"]],
    ["nb", "Norwegian", ["nor", "nob", "norwegian"]],
    ["fi", "Finnish", ["fi", "fin", "finnish"]],
    ["tr", "Turkish", ["tr", "tur", "turkish"]],
    ["el", "Greek", ["el", "gre", "ell", "greek"]],
    ["he", "Hebrew", ["he", "heb", "hebrew"]],
    ["hu", "Hungarian", ["hu", "hun", "hungarian"]],
    ["cs", "Czech", ["cs", "cze", "ces", "czech"]],
    ["ro", "Romanian", ["ro", "rum", "ron", "romanian"]]
  ];
  var LANGUAGE_BY_TOKEN = {};
  LANGUAGES.forEach(function (l) {
    l[2].forEach(function (t) { LANGUAGE_BY_TOKEN[t] = { code: l[0], name: l[1] }; });
  });

  var SUBS_FOLDER = /^(subs?|subtitles?|subtitulos|sous[ ._-]?titres?|st|srt|vostfr|captions?)$/i;
  var EPISODE = /(?:^|[^a-z0-9])s(\d{1,2})[ ._-]?e(\d{1,3})(?![0-9])|(?:^|[^a-z0-9])(\d{1,2})x(\d{2,3})(?![0-9])/i;

  function extensionOf(name) {
    var dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  }

  function baseOf(name) {
    var dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(0, dot) : name;
  }

  function norm(s) {
    return s.toLowerCase().replace(/[._\-()[\]{}]+/g, " ").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
  }

  function startsWith(s, prefix) {
    return s.slice(0, prefix.length) === prefix;
  }

  function episodeTag(s) {
    var m = EPISODE.exec(s);
    if (!m) return null;
    return Number(m[1] || m[3]) + "x" + Number(m[2] || m[4]);
  }

  function isSubtitleName(name) {
    return name.charAt(0) !== "." && EXTENSIONS.indexOf(extensionOf(name)) >= 0;
  }

  function isVideoName(name) {
    return VIDEO_EXTENSIONS.indexOf(extensionOf(name)) >= 0;
  }

  function compareText(a, b) {
    var pad = function (s) { return s.toLowerCase().replace(/\d+/g, function (d) { return ("0000000000" + d).slice(-10); }); };
    var x = pad(a);
    var y = pad(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }

  /** Label and language for one file, from what its name adds to the video's name. */
  function describe(c, videoName) {
    var rest = baseOf(c.name);
    var videoBase = baseOf(videoName);
    if (startsWith(norm(rest), norm(videoBase))) {
      var need = norm(videoBase).replace(/ /g, "").length;
      var i = 0;
      while (i < rest.length && need > 0) {
        if (!/[._\-()[\]{}\s]/.test(rest.charAt(i))) need--;
        i++;
      }
      rest = rest.slice(i);
    }
    rest = rest.replace(/^[\s._-]+/, "").replace(/^\d{1,2}_/, "");
    var tokens = norm(rest).split(" ").filter(function (t) { return t; });
    var language = null;
    var raw = rest.toLowerCase().split(/[\s._()[\]]+/);
    var all = tokens.concat(raw);
    for (var k = 0; k < all.length && !language; k++) language = LANGUAGE_BY_TOKEN[all[k]] || null;
    var flags = [];
    if (tokens.indexOf("forced") >= 0 || tokens.indexOf("force") >= 0 || tokens.indexOf("forces") >= 0) flags.push("Forced");
    if (tokens.indexOf("sdh") >= 0 || tokens.indexOf("hi") >= 0 || tokens.indexOf("cc") >= 0) flags.push("SDH");
    var label = language ? language.name : rest.replace(/[._]+/g, " ").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "") || "Subtitles";
    if (flags.length) label += " (" + flags.join(", ") + ")";
    return { relPath: c.relPath, name: c.name, extension: extensionOf(c.name), label: label, language: language ? language.code : "", file: c.file };
  }

  /**
   * Finds the subtitle files that go with [videoName]. [list](relDir, callback(entries|null)) lists
   * a folder relative to the video's folder ("" = the video's folder; entries are
   * { name, isDirectory, size?, file? }). Calls done(files) with { relPath, label, language,
   * extension, file } (file = whatever the listing gave for it).
   */
  function find(videoName, list, done) {
    list("", function (root) {
      if (!root) { done([]); return; }
      var videoBase = norm(baseOf(videoName));
      var videoEpisode = episodeTag(videoName);
      var onlyVideo = root.filter(function (e) {
        return !e.isDirectory && isVideoName(e.name) && !/\b(sample|trailer)\b/.test(norm(e.name));
      }).length <= 1;
      var candidates = [];
      var listed = 0;

      function relatesToVideo(folder) {
        return startsWith(norm(folder), videoBase) || (videoEpisode !== null && episodeTag(folder) === videoEpisode);
      }

      // Folders are visited one after the other, in order, so the result doesn't depend on timing.
      function visit(entries, dirs, insideSubs, next) {
        var prefix = dirs.length ? dirs.join("/") + "/" : "";
        entries.forEach(function (e) {
          if (!e.isDirectory && isSubtitleName(e.name) && (e.size == null || e.size <= MAX_BYTES)) {
            candidates.push({ relPath: prefix + e.name, name: e.name, dirs: dirs, file: e.file });
          }
        });
        if (dirs.length >= MAX_DEPTH) { next(); return; }
        var folders = entries.filter(function (e) { return e.isDirectory && e.name.charAt(0) !== "."; });
        var i = 0;
        (function step() {
          if (i >= folders.length) { next(); return; }
          var f = folders[i++];
          var name = f.name.replace(/^\s+|\s+$/g, "");
          var worth = SUBS_FOLDER.test(name) || relatesToVideo(f.name) || insideSubs || (onlyVideo && folders.length <= 10);
          if (!worth || listed >= MAX_FOLDERS) { step(); return; }
          listed++;
          list(prefix + f.name, function (children) {
            if (!children || children.some(function (c) { return !c.isDirectory && isVideoName(c.name); })) { step(); return; }
            visit(children, dirs.concat([f.name]), insideSubs || SUBS_FOLDER.test(name), step);
          });
        })();
      }

      visit(root, [], false, function () {
        var matches = candidates.filter(function (c) {
          var fileBase = norm(baseOf(c.name));
          var tags = [episodeTag(c.name)].concat(c.dirs.map(episodeTag)).filter(function (t) { return t !== null; });
          if (videoEpisode && tags.length > 0 && tags.indexOf(videoEpisode) < 0) return false;
          if (startsWith(fileBase, videoBase)) return true;
          if (c.dirs.some(function (d) { return startsWith(norm(d), videoBase); })) return true;
          if (videoEpisode && tags.indexOf(videoEpisode) >= 0) return true;
          return onlyVideo;
        });
        var files = matches.map(function (c) { return describe(c, videoName); });
        files.sort(function (a, b) {
          return (a.relPath.split("/").length - b.relPath.split("/").length) || compareText(a.label, b.label) || compareText(a.relPath, b.relPath);
        });
        var seen = {};
        files.forEach(function (f) {
          seen[f.label] = (seen[f.label] || 0) + 1;
          if (seen[f.label] > 1) f.label = f.label + " " + seen[f.label];
        });
        done(files);
      });
    });
  }

  // --- Cues -------------------------------------------------------------------------------

  var TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;

  function seconds(s) {
    var m = TIME.exec(s);
    if (!m) return null;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] + "00").slice(0, 3)) / 1000;
  }

  function escapeHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function tidyLines(s) {
    return s.split("\n").map(function (l) { return l.replace(/^\s+|\s+$/g, ""); }).filter(function (l) { return l; }).join("\n");
  }

  /** SRT/WebVTT text as safe HTML: <i>, <b>, <u> kept, everything else shown as text. */
  function cleanSrtText(s) {
    return tidyLines(
      escapeHtml(
        s.replace(/\{\\[^}]*\}/g, "")
          .replace(/<\/?font[^>]*>/gi, "")
          .replace(/<(\/?)([ibu])\s*>/gi, function (_m, close, tag) { return "\u0001" + close + tag.toLowerCase() + "\u0002"; })
          .replace(/<[^>]*>/g, "")
      ).replace(/\u0001/g, "<").replace(/\u0002/g, ">")
    );
  }

  function parseTimedBlocks(text) {
    var cues = [];
    var lines = text.replace(/\r\n?/g, "\n").split("\n");
    for (var i = 0; i < lines.length; i++) {
      var arrow = lines[i].indexOf("-->");
      if (arrow < 0) continue;
      var start = seconds(lines[i].slice(0, arrow));
      var end = seconds(lines[i].slice(arrow + 3));
      if (start === null || end === null) continue;
      var body = [];
      while (i + 1 < lines.length && lines[i + 1].replace(/\s+/g, "") !== "") {
        if (lines[i + 1].indexOf("-->") >= 0 && seconds(lines[i + 1]) !== null) break;
        body.push(lines[++i]);
      }
      var cleaned = cleanSrtText(body.join("\n"));
      if (cleaned) cues.push({ start: start, end: end, html: cleaned });
    }
    return cues;
  }

  function parseAss(text) {
    var cues = [];
    var inEvents = false;
    var format = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
    text.replace(/\r\n?/g, "\n").split("\n").forEach(function (raw) {
      var line = raw.replace(/^\s+|\s+$/g, "");
      if (line.charAt(0) === "[") { inEvents = line.toLowerCase() === "[events]"; return; }
      if (!inEvents) return;
      if (/^format\s*:/i.test(line)) {
        format = line.slice(line.indexOf(":") + 1).split(",").map(function (f) { return f.replace(/\s+/g, "").toLowerCase(); });
        return;
      }
      if (!/^dialogue\s*:/i.test(line)) return;
      var parts = line.slice(line.indexOf(":") + 1).split(",");
      var fields = parts.slice(0, format.length - 1).concat([parts.slice(format.length - 1).join(",")]);
      var get = function (n) { return (fields[format.indexOf(n)] || "").replace(/^\s+|\s+$/g, ""); };
      var start = seconds(get("start"));
      var end = seconds(get("end"));
      var body = fields[format.indexOf("text")] || "";
      if (start === null || end === null || /\{[^}]*\\p[1-9]/.test(body)) return;
      var italic = /\{[^}]*\\i1/.test(body);
      body = tidyLines(escapeHtml(body.replace(/\{[^}]*\}/g, "").replace(/\\N/gi, "\n").replace(/\\h/g, " ")));
      if (body) cues.push({ start: start, end: end, html: italic ? "<i>" + body + "</i>" : body });
    });
    return cues;
  }

  /** Cues ({ start, end, html }, seconds) sorted by start time. */
  function parse(text, extension) {
    var ext = (extension || "").toLowerCase();
    var cues = ext === "ass" || ext === "ssa" || (/^\s*\[script info\]/i.test(text) && text.indexOf("-->") < 0) ? parseAss(text) : parseTimedBlocks(text);
    return cues.sort(function (a, b) { return a.start - b.start; });
  }

  /** The HTML to show at [time] (overlapping cues one under the other), "" when none. */
  function htmlAt(cues, time) {
    var out = [];
    for (var i = 0; i < cues.length && cues[i].start <= time; i++) {
      if (time < cues[i].end) out.push(cues[i].html);
    }
    return out.join("\n").replace(/\n/g, "<br>");
  }

  return { find: find, parse: parse, htmlAt: htmlAt, MAX_BYTES: MAX_BYTES };
})();
