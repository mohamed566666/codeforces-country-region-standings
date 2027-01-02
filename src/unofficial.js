/*
 * Codeforces Country & Region Standings — unofficial participants collector.
 *
 * The public contest.standings API only returns "trusted" official rows.
 * Unrated contestants and out-of-competition participants are only available
 * in the "show unofficial" standings HTML, paginated 200 rows at a time.
 *
 * This module fetches those pages from the standings page (same-origin, with
 * the user's cookies, so Cloudflare clearance matches the page), parses the
 * ranked non-virtual rows, and returns a compact list that the service worker
 * merges with the official API standings.
 */
(function (root) {
  "use strict";

  const PAGE_CONCURRENCY = 4;
  const CLEARANCE_TIMEOUT_MS = 25000;
  const CLEARANCE_POLL_MS = 1200;
  const MAX_CLEARANCES = 2;

  function pageUrl(contestId, page) {
    return `/contest/${encodeURIComponent(String(contestId))}/standings/page/${page}?showUnofficial=true`;
  }

  function parseNumber(text) {
    const raw = String(text == null ? "" : text).replace(/[\s,\u00a0]/g, "");
    if (!raw) return 0;
    const value = Number(raw);
    return Number.isFinite(value) ? value : 0;
  }

  function decodeHandle(href) {
    const match = /\/profile\/([^/?#]+)/.exec(String(href || ""));
    if (!match) return "";
    try {
      return decodeURIComponent(match[1]);
    } catch (_) {
      return match[1];
    }
  }

  /**
   * Contest-cell times only show HH:MM. Treat them as the end of that minute
   * (HH:MM:59) so a hidden participant never beats an official participant
   * whose exact submission time falls in the same displayed minute.
   */
  function parseTimeToSeconds(text) {
    const raw = String(text || "").trim();
    if (!raw) return null;
    const parts = raw.split(":").map((part) => parseInt(part, 10));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 3600 + parts[1] * 60 + 59;
    if (parts.length === 1) return parts[0] * 60 + 59;
    return null;
  }

  /** Map the native standings header to column roles and problem columns. */
  function parseHeader(table, problemIndexes) {
    let headerRow = null;
    for (const tr of table.querySelectorAll("tr")) {
      if (tr.querySelectorAll("th").length >= 2) {
        headerRow = tr;
        break;
      }
    }
    if (!headerRow) return null;
    const ths = Array.from(headerRow.querySelectorAll("th"));
    const info = {
      rankCol: 0,
      whoCol: 1,
      scoreCol: -1,
      penaltyCol: -1,
      hacksCol: -1,
      problemCols: {}
    };
    ths.forEach((th, index) => {
      const link = th.querySelector('a[href*="/problem/"]');
      if (link) {
        const match = /\/problem\/([^/?#]+)/.exec(link.getAttribute("href") || "");
        if (match) {
          const key = decodeURIComponent(match[1]).toUpperCase();
          info.problemCols[key] = index;
        }
        return;
      }
      const text = String(th.textContent || "").replace(/\s+/g, " ").trim();
      const lower = text.toLowerCase();
      const title = String(th.getAttribute("title") || "");
      if (text === "#" || index === 0) info.rankCol = index;
      else if (lower === "who" || lower === "contestant") info.whoCol = index;
      else if (text === "=" || /score/i.test(title)) info.scoreCol = index;
      else if (/penalty/i.test(text)) info.penaltyCol = index;
      else if (/hacks/i.test(title) || text === "*") info.hacksCol = index;
    });
    info.problemPositions = (problemIndexes || []).map((index) => {
      const key = String(index || "").toUpperCase();
      return Object.prototype.hasOwnProperty.call(info.problemCols, key) ? info.problemCols[key] : -1;
    });
    return info;
  }

  function parseLastPage(doc) {
    let last = 1;
    for (const el of doc.querySelectorAll(".custom-links-pagination .page-index")) {
      const value = parseInt(el.getAttribute("pageindex") || el.getAttribute("pageIndex") || "", 10);
      if (Number.isFinite(value) && value > last) last = value;
    }
    if (last === 1) {
      for (const a of doc.querySelectorAll('a[href*="/standings/page/"]')) {
        const match = /\/standings\/page\/(\d+)/.exec(a.getAttribute("href") || "");
        if (match) {
          const value = parseInt(match[1], 10);
          if (Number.isFinite(value) && value > last) last = value;
        }
      }
    }
    return last;
  }

  /** Convert one problem cell into [points, rejected, timeSeconds]. */
  function parseProblemCell(td) {
    if (!td) return [0, 0, null];
    const accepted = td.querySelector(".cell-passed-system-test, .cell-accepted, .cell-partial");
    if (accepted) {
      const numeric = accepted.classList.contains("cell-passed-system-test") ||
        accepted.classList.contains("cell-partial");
      const points = numeric ? parseNumber(accepted.textContent) : 1;
      if (!(points > 0)) return [0, 0, null];
      let rejected = 0;
      if (numeric) {
        const match = /Passed System Test,\s*\+(\d+)/.exec(String(td.getAttribute("title") || ""));
        if (match) rejected = parseInt(match[1], 10) || 0;
      } else {
        const match = /^\s*\+(\d+)/.exec(String(accepted.textContent || ""));
        if (match) rejected = parseInt(match[1], 10) || 0;
      }
      const timeEl = td.querySelector(".cell-time");
      return [points, rejected, timeEl ? parseTimeToSeconds(timeEl.textContent) : null];
    }
    const rejectedEl = td.querySelector(".cell-rejected");
    if (rejectedEl) {
      const match = /(\d+)/.exec(rejectedEl.textContent || "");
      return [0, match ? parseInt(match[1], 10) || 0 : 0, null];
    }
    return [0, 0, null];
  }

  /**
   * Parse one "show unofficial" standings page.
   * Returns { lastPage, hasRanked, rows } or null when the page has no standings table.
   *
   * Only ranked, non-virtual rows are returned. Practice rows (no rank) and
   * virtual participants (`#` superscript) are ignored. Out-of-competition
   * rows (`<small>*</small>`) get type 2, everyone else type 0.
   */
  function parseStandingsPage(html, options) {
    const problemIndexes = (options && options.problemIndexes) || [];
    let doc;
    try {
      doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    } catch (_) {
      return null;
    }
    const table = doc.querySelector("div.datatable table.standings");
    if (!table) return null;
    const header = parseHeader(table, problemIndexes);
    if (!header) return null;
    const lastPage = parseLastPage(doc);
    const rows = [];
    let hasRanked = false;

    for (const tr of table.querySelectorAll("tr[participantid], tr[participantId]")) {
      const tds = Array.from(tr.children).filter((el) => el.tagName === "TD");
      if (tds.length < 3) continue;
      const participantId = String(
        tr.getAttribute("participantId") || tr.getAttribute("participantid") || ""
      ).trim();
      if (!participantId) continue;

      const rankText = String((tds[header.rankCol] || {}).textContent || "").trim();
      const rankMatch = /^(\d+)/.exec(rankText);
      if (!rankMatch) continue; // unranked practice row
      hasRanked = true;

      const whoCell = tds[header.whoCol] || tr.querySelector(".contestant-cell");
      if (!whoCell) continue;
      // Virtual participants carry a "#" superscript (or a participant-page link).
      if (whoCell.querySelector("sup") || whoCell.querySelector('a[href*="/standings/participant/"]')) {
        continue;
      }

      const handles = [];
      for (const a of whoCell.querySelectorAll('a[href*="/profile/"]')) {
        const handle = decodeHandle(a.getAttribute("href"));
        if (handle && !handles.includes(handle)) handles.push(handle);
      }
      const teamLink = whoCell.querySelector('a[href*="/team/"]');
      let teamId = "";
      let teamName = "";
      if (teamLink) {
        const match = /\/team\/(\d+)/.exec(teamLink.getAttribute("href") || "");
        if (match) teamId = match[1];
        teamName = String(teamLink.textContent || "").trim();
      }
      if (!handles.length && !teamName) continue;

      // `<small>*</small>` marks out-of-competition (unofficial) participants.
      const type = whoCell.querySelector("small") ? 2 : 0;
      const scoreCell = header.scoreCol >= 0 ? tds[header.scoreCol] : null;
      const penaltyCell = header.penaltyCol >= 0 ? tds[header.penaltyCol] : null;
      const hacks = [0, 0];
      if (header.hacksCol >= 0 && tds[header.hacksCol]) {
        const hackCell = tds[header.hacksCol];
        const ok = hackCell.querySelector(".successfulChallengeCount");
        const bad = hackCell.querySelector(".unsuccessfulChallengeCount");
        const okMatch = /(\d+)/.exec((ok && ok.textContent) || "");
        const badMatch = /(\d+)/.exec((bad && bad.textContent) || "");
        hacks[0] = okMatch ? parseInt(okMatch[1], 10) || 0 : 0;
        hacks[1] = badMatch ? parseInt(badMatch[1], 10) || 0 : 0;
      }

      const results = problemIndexes.map((_index, position) => {
        const column = header.problemPositions[position];
        return column >= 0 ? parseProblemCell(tds[column]) : [0, 0, null];
      });

      rows.push({
        rank: parseInt(rankMatch[1], 10),
        participantId,
        type,
        handles,
        teamId,
        teamName,
        points: scoreCell ? parseNumber(scoreCell.textContent) : 0,
        penalty: penaltyCell ? parseNumber(penaltyCell.textContent) : null,
        hacks,
        results
      });
    }

    return { lastPage, hasRanked, rows };
  }

  async function fetchPageText(url, signal) {
    try {
      const options = { credentials: "include", cache: "no-store" };
      if (signal) options.signal = signal;
      const response = await fetch(url, options);
      const text = await response.text();
      const challenge = response.status === 403 ||
        /Just a moment|Performing security verification|cf-browser-verification/i.test(text.slice(0, 6000));
      if (!response.ok || challenge) {
        return { ok: false, status: response.status, text, challenge, aborted: false };
      }
      return { ok: true, status: response.status, text, challenge: false, aborted: false };
    } catch (_) {
      return { ok: false, status: 0, text: "", challenge: false, aborted: Boolean(signal && signal.aborted) };
    }
  }

  /**
   * Cloudflare sometimes challenges the unofficial-standings pagination URLs
   * when the browser has no clearance cookie yet. A hidden same-origin iframe
   * runs the challenge like a normal navigation; once it passes, our fetches
   * succeed. Resolves true when a fetch works, false on timeout/abort.
   */
  function waitForClearance(url, shouldStop, signal) {
    return new Promise((resolve) => {
      let finished = false;
      const iframe = document.createElement("iframe");
      iframe.setAttribute("data-cfcs-clearance", "1");
      iframe.setAttribute("aria-hidden", "true");
      iframe.tabIndex = -1;
      iframe.style.cssText =
        "position:fixed;left:-10000px;top:-10000px;width:1200px;height:800px;border:0;opacity:0;pointer-events:none;";
      iframe.src = url;
      let timer = 0;
      const started = Date.now();

      const cleanup = (ok) => {
        if (finished) return;
        finished = true;
        clearInterval(timer);
        try {
          iframe.remove();
        } catch (_) {
          /* ignore */
        }
        resolve(ok);
      };

      timer = setInterval(async () => {
        if (finished) return;
        if ((shouldStop && shouldStop()) || (signal && signal.aborted)) return cleanup(false);
        if (Date.now() - started > CLEARANCE_TIMEOUT_MS) return cleanup(false);
        const probe = await fetchPageText(url, signal);
        if (finished) return;
        if (probe.ok) cleanup(true);
      }, CLEARANCE_POLL_MS);

      (document.body || document.documentElement).appendChild(iframe);
    });
  }

  /**
   * Fetch every ranked "show unofficial" standings page and return parsed rows
   * in standings order. Resolves { ok: true, rows, pages } or
   * { ok: false, reason: "unavailable" | "stopped" }.
   */
  async function collect(options) {
    const contestId = String((options && options.contestId) || "");
    const problemIndexes = ((options && options.problemIndexes) || []).map((index) => String(index));
    const onProgress = options && typeof options.onProgress === "function" ? options.onProgress : null;
    const shouldStop = options && typeof options.shouldStop === "function" ? options.shouldStop : null;
    const signal = (options && options.signal) || null;
    const parseOptions = { problemIndexes };
    const cache = new Map();
    let clearancesUsed = 0;
    let challengeBlocked = false;

    const stopped = () => Boolean((shouldStop && shouldStop()) || (signal && signal.aborted));
    const report = (update) => {
      if (!onProgress) return;
      try {
        onProgress(update);
      } catch (_) {
        /* progress is best-effort */
      }
    };

    async function getPage(page) {
      if (stopped()) return null;
      if (cache.has(page)) return cache.get(page);
      const url = pageUrl(contestId, page);
      let response = await fetchPageText(url, signal);
      if (stopped()) return null;
      let parsed = null;
      if (response.ok) {
        parsed = parseStandingsPage(response.text, parseOptions);
        if (!parsed) response = { ...response, challenge: false, ok: false };
      }
      if (!parsed && !response.ok) {
        if (response.challenge && !challengeBlocked) {
          if (clearancesUsed < MAX_CLEARANCES) {
            clearancesUsed++;
            const cleared = await waitForClearance(url, shouldStop, signal);
            if (stopped()) return null;
            if (cleared) {
              response = await fetchPageText(url, signal);
              if (stopped()) return null;
              if (response.ok) parsed = parseStandingsPage(response.text, parseOptions);
            } else {
              challengeBlocked = true;
            }
          } else {
            challengeBlocked = true;
          }
        } else if (response.challenge) {
          challengeBlocked = true;
        }
      }
      if (!parsed && stopped()) return null;
      cache.set(page, parsed);
      return parsed;
    }

    report({ phase: "checking" });
    const first = await getPage(1);
    if (stopped()) return { ok: false, reason: "stopped" };
    if (!first) return { ok: false, reason: "unavailable" };

    const totalPagesAll = Math.max(1, first.lastPage || 1);
    let lastRankedPage = 1;
    if (totalPagesAll > 1) {
      const lastParsed = await getPage(totalPagesAll);
      if (stopped()) return { ok: false, reason: "stopped" };
      if (lastParsed && lastParsed.hasRanked) {
        lastRankedPage = totalPagesAll;
      } else {
        // Ranked rows are contiguous from page 1; find the last ranked page.
        let low = 1;
        let high = totalPagesAll;
        while (high - low > 1) {
          if (stopped()) return { ok: false, reason: "stopped" };
          const mid = Math.floor((low + high) / 2);
          const parsed = await getPage(mid);
          if (stopped()) return { ok: false, reason: "stopped" };
          if (parsed && parsed.hasRanked) low = mid;
          else high = mid;
        }
        lastRankedPage = low;
      }
    }

    let completed = 0;
    const queued = [];
    for (let page = 1; page <= lastRankedPage; page++) {
      if (cache.has(page) && cache.get(page)) completed++;
      else if (!cache.has(page)) queued.push(page);
    }
    const total = lastRankedPage;
    report({ phase: "pages", done: completed, total });

    let failed = false;
    let nextIndex = 0;
    const worker = async () => {
      while (!failed) {
        if (stopped()) return;
        const myIndex = nextIndex++;
        if (myIndex >= queued.length) return;
        const page = queued[myIndex];
        let parsed = await getPage(page);
        if (!parsed && !stopped()) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          cache.delete(page);
          parsed = await getPage(page);
        }
        if (stopped()) return;
        if (!parsed) {
          failed = true;
          return;
        }
        completed++;
        if (completed % 4 === 0 || completed === total) report({ phase: "pages", done: completed, total });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(PAGE_CONCURRENCY, Math.max(1, queued.length)) }, () => worker())
    );
    if (stopped()) return { ok: false, reason: "stopped" };
    if (failed) return { ok: false, reason: "unavailable" };
    report({ phase: "pages", done: total, total });

    const rows = [];
    for (let page = 1; page <= lastRankedPage; page++) {
      const parsed = cache.get(page);
      if (parsed && parsed.rows && parsed.rows.length) rows.push(...parsed.rows);
    }
    return { ok: true, rows, pages: lastRankedPage, totalPages: totalPagesAll };
  }

  const api = {
    PAGE_CONCURRENCY,
    pageUrl,
    parseStandingsPage,
    parseTimeToSeconds,
    collect
  };
  root.CFCSunofficial = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
