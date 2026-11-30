// pathSafety.js — the shared directory-jail containment check reused by
// safePath() and the two file-mutation routes (mkdir, upload) that used to
// each carry their own copy of the same broken check. Extracted from
// server.js specifically so this is unit-testable without requiring
// server.js itself (see configLoader.js/notifyToken.js for the same
// rationale applied elsewhere in this codebase).
//
// See CODE_AUDIT.md P1-1: a bare `candidatePath.startsWith(folder)` string
// check has no notion of a path-segment boundary — a sibling directory
// whose name happens to extend folder's own string (folder ".../gcode",
// sibling ".../gcode-backup") passes it incorrectly. path.relative() gives
// a segment-aware answer instead: compute the relative path FROM folder TO
// the candidate, then check whether that relative path ever needs to climb
// upward (exactly ".." or a ".." + separator prefix) or lands on a
// different root entirely (an absolute result — e.g. a different Windows
// drive, which has no common ancestor to express a relative path from) —
// either means the candidate is outside folder, regardless of what its raw
// string happens to look like. This also handles folder being the
// filesystem root correctly, with no double-separator artifact the naive
// `candidatePath.startsWith(folder + path.sep)` form would have there.
//
// Deliberately checks the FIRST SEGMENT of the relative path, not just any
// ".." substring — a real (if oddly named) descendant like folder/"..hidden"
// produces the relative path "..hidden", which starts with ".." as raw
// characters but is not an upward-traversal token; only an exact ".." or a
// ".." immediately followed by a separator means "go up a level."
//
// Lexical only — does not resolve symlinks. A symlink planted inside folder
// pointing outside it is a different question, with different semantics
// particularly for mkdir/upload targets that may not exist yet on disk;
// deliberately not handled here.
const path = require("path");

function isPathWithinFolder(candidatePath, folder) {
  const rel = path.relative(folder, candidatePath);
  if (rel === "") return true;
  if (path.isAbsolute(rel)) return false;
  if (rel === ".." || rel.startsWith(".." + path.sep)) return false;
  return true;
}

function resolveWithinFolder(sub, folder) {
  if (!sub) return null;
  const resolved = path.resolve(folder, sub);
  return isPathWithinFolder(resolved, folder) ? resolved : null;
}

// ---- Server folders in error texts ----
// About sixty routes answer a failure with the error's own message, and a
// system error names full paths ("EACCES: permission denied, open
// '/home/…/users.json'"). Instead of trusting each of them, every JSON answer
// passes through makeErrorPathScrubber() (mounted once in server.js): for
// anyone but an Admin, a known server folder inside an `error` text is cut
// down to what that person may know. Only `error` texts are touched (the
// answer's own, and those of its `results`), never data a route sends on
// purpose, and never the status code. An Admin gets the whole text: the same
// folders are shown to an Admin in Settings.
//
// roots: { shared: [folders whose inside the person browses anyway: the
// G-code folder], hidden: [every other server folder] }. A path inside a
// shared folder is shown relative to it, as the file browser shows it; a
// hidden folder is replaced by "[server folder]". The longest folder is
// applied first; a name that merely starts the same ("/mnt/FilesOld" against
// "/mnt/Files") is not touched. Windows folders match in either slash and
// any letter case.
function scrubServerPaths(text, roots) {
  if (typeof text !== "string" || !text) return text;
  const list = [];
  for (const [kind, arr] of [["shared", (roots && roots.shared) || []], ["hidden", (roots && roots.hidden) || []]]) {
    for (const r of arr) {
      if (typeof r !== "string") continue;
      const root = r.replace(/[\\/]+$/, "");
      if (root.length < 2 || /^[A-Za-z]:$/.test(root)) continue;      // never "/" or a bare drive
      list.push({ kind, root });
    }
  }
  list.sort((a, b) => b.root.length - a.root.length);
  let out = text;
  for (const { kind, root } of list) {
    const win = /^[A-Za-z]:[\\/]/.test(root) || root.includes("\\");
    const pattern = root.split(/[\\/]/).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(win ? "[\\\\/]" : "/");
    const re = new RegExp(pattern + "(?:([\\\\/])|(?![A-Za-z0-9_.-]))", win ? "gi" : "g");
    out = out.replace(re, (m, sep) => kind === "shared" ? (sep ? "" : "[G-code folder]") : "[server folder]" + (sep || ""));
  }
  return out;
}
function scrubErrorBody(body, roots) {
  let out = body;
  if (typeof body.error === "string") {
    const e = scrubServerPaths(body.error, roots);
    if (e !== body.error) out = { ...out, error: e };
  }
  if (Array.isArray(body.results)) {
    let changed = false;
    const results = body.results.map(x => {
      if (!x || typeof x !== "object" || typeof x.error !== "string") return x;
      const e = scrubServerPaths(x.error, roots);
      if (e === x.error) return x;
      changed = true;
      return { ...x, error: e };
    });
    if (changed) out = { ...out, results };
  }
  return out;
}
// roots() and isAdmin(req) are read when the answer is sent, so they see the
// folders as configured now and the person the auth middleware resolved.
function makeErrorPathScrubber({ roots, isAdmin }) {
  return function errorPathScrubber(req, res, next) {
    const json = res.json.bind(res);
    res.json = body => {
      let out = body;
      try { if (body && typeof body === "object" && !Array.isArray(body) && !isAdmin(req)) out = scrubErrorBody(body, roots()); }
      catch { out = body; }      // the safeguard never turns an answer into a failure
      return json(out);
    };
    next();
  };
}

module.exports = { isPathWithinFolder, resolveWithinFolder, scrubServerPaths, makeErrorPathScrubber };
