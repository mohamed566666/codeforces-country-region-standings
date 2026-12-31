/*
 * Shared helpers for Codeforces Country & Region Standings.
 * Loaded as a classic script in the content script, service worker and popup,
 * and also importable from Node for unit tests.
 */
(function (root) {
  "use strict";

  // Codeforces accepts a form-encoded `handles` field of up to 65536 characters
  // and at most 10000 handles per user.info request. Keep a small safety margin.
  const USER_CHUNK_MAX_CHARS = 65000;
  const USER_CHUNK_MAX_HANDLES = 10000;

  const TYPE_CODES = Object.freeze({
    CONTESTANT: 0,
    VIRTUAL: 1,
    OUT_OF_COMPETITION: 2,
    PRACTICE: 3,
    MANAGER: 4
  });
  const TYPE_NAMES = ["CONTESTANT", "VIRTUAL", "OUT_OF_COMPETITION", "PRACTICE", "MANAGER"];

  /**
   * Split handles into batches that fit one `user.info` form POST.
   * @param {Iterable<string>} handles
   * @returns {string[][]}
   */
  function chunkHandles(handles) {
    const chunks = [];
    let current = [];
    let chars = 0;

    for (const raw of handles) {
      const handle = String(raw);
      if (!handle) continue;
      const separator = current.length ? 1 : 0;
      if (
        current.length &&
        (chars + separator + handle.length > USER_CHUNK_MAX_CHARS ||
          current.length >= USER_CHUNK_MAX_HANDLES)
      ) {
        chunks.push(current);
        current = [];
        chars = 0;
      }
      chars += handle.length + (current.length ? 1 : 0);
      current.push(handle);
    }

    if (current.length) chunks.push(current);
    return chunks;
  }

  function serializeHandles(handles) {
    return handles.join(";");
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  /** "newbie" | "pupil" | ... -> CSS class suffix used by the content script. */
  function ratingTier(rating) {
    if (typeof rating !== "number" || !Number.isFinite(rating)) return "unrated";
    if (rating < 1200) return "newbie";
    if (rating < 1400) return "pupil";
    if (rating < 1600) return "specialist";
    if (rating < 1900) return "expert";
    if (rating < 2100) return "candidate-master";
    if (rating < 2400) return "master";
    if (rating < 3000) return "grandmaster";
    return "legendary";
  }

  function ratingClass(rating) {
    return "cfcs-user-" + ratingTier(rating);
  }

  /** Detailed Codeforces rank title for a rating (empty for unrated/0). */
  function rankTitleForRating(rating) {
    if (typeof rating !== "number" || !Number.isFinite(rating) || rating <= 0) return "";
    if (rating < 1200) return "newbie";
    if (rating < 1400) return "pupil";
    if (rating < 1600) return "specialist";
    if (rating < 1900) return "expert";
    if (rating < 2100) return "candidate master";
    if (rating < 2300) return "master";
    if (rating < 2400) return "international master";
    if (rating < 2600) return "grandmaster";
    if (rating < 3000) return "international grandmaster";
    return "legendary grandmaster";
  }

  /** Format 496.0 as "496" and 492.5 as "492.5". */
  function formatScore(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "0";
    const rounded = Math.round(value * 100) / 100;
    if (Number.isInteger(rounded)) return String(rounded);
    return rounded.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  }

  /** Contest clock as shown on Codeforces: HH:MM (hours:minutes). */
  function formatTime(seconds) {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "";
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return String(hours).padStart(2, "0") + ":" + String(minutes).padStart(2, "0");
  }

  function formatCount(value) {
    return Number(value || 0).toLocaleString("en-US");
  }

  /**
   * Compact page list with ellipses, e.g. buildPageList(5, 20)
   * -> [1, "…", 4, 5, 6, "…", 20].
   */
  function buildPageList(current, total) {
    const totalPages = Math.max(1, Math.floor(total) || 1);
    const page = clamp(Math.floor(current) || 1, 1, totalPages);
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    const pages = new Set([1, totalPages, page - 1, page, page + 1]);
    if (page <= 3) [2, 3, 4].forEach((p) => pages.add(p));
    if (page >= totalPages - 2) {
      [totalPages - 3, totalPages - 2, totalPages - 1].forEach((p) => pages.add(p));
    }

    const sorted = Array.from(pages)
      .filter((p) => p >= 1 && p <= totalPages)
      .sort((a, b) => a - b);

    const out = [];
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push("…");
      out.push(sorted[i]);
    }
    return out;
  }

  /**
   * For each problem column, find the participant who solved it first (smallest
   * accepted time) inside `rows`. Rows are expected in standings order, so an
   * exact time tie goes to the higher-ranked participant. Returns an array of
   * row references (or null for problems nobody in `rows` solved).
   * Each row must expose `results[j] = [points, rejected, bestTimeSeconds]`.
   */
  function computeFirstSolvers(rows, problemCount) {
    const firstRows = new Array(problemCount).fill(null);
    const firstTimes = new Array(problemCount).fill(null);
    for (const row of rows || []) {
      const results = (row && row.results) || [];
      for (let i = 0; i < problemCount; i++) {
        const result = results[i];
        if (!result) continue;
        const points = result[0];
        const time = result[2];
        if (typeof points !== "number" || !(points > 0)) continue;
        if (typeof time !== "number" || !Number.isFinite(time) || time < 0) continue;
        if (firstRows[i] === null || time < firstTimes[i]) {
          firstRows[i] = row;
          firstTimes[i] = time;
        }
      }
    }
    return firstRows;
  }

  function normalizeContestId(value) {
    const text = String(value == null ? "" : value).trim();
    return /^\d+$/.test(text) ? text : "";
  }

  function capitalize(text) {
    return String(text || "").replace(/\b\w/g, (c) => c.toUpperCase());
  }

  const api = {
    USER_CHUNK_MAX_CHARS,
    USER_CHUNK_MAX_HANDLES,
    TYPE_CODES,
    TYPE_NAMES,
    chunkHandles,
    serializeHandles,
    clamp,
    ratingTier,
    ratingClass,
    rankTitleForRating,
    formatScore,
    formatTime,
    formatCount,
    buildPageList,
    normalizeContestId,
    computeFirstSolvers,
    capitalize
  };

  root.CFCSLib = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
