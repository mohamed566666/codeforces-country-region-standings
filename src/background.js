/*
 * Codeforces Country & Region Standings — MV3 service worker.
 *
 * Responsibilities:
 *  - Fetch contest standings (1 GET) and participant profile metadata
 *    (a few batched form POSTs, 4 in parallel).
 *  - Cache everything in IndexedDB so revisits and later contests are fast.
 *  - Stream progress to the content script over a runtime port.
 */
importScripts(chrome.runtime.getURL("src/lib.js"));

const {
  chunkHandles,
  serializeHandles,
  TYPE_CODES,
  normalizeContestId,
  rankTitleForRating
} = self.CFCSLib;

const API_BASE = "https://codeforces.com/api/";
const PROFILE_CONCURRENCY = 4;

const DB_NAME = "cfcs-db";
const DB_VERSION = 1;
const USER_CACHE_KEY = "map";
const CONTEST_CACHE_VERSION = 4; // bump when the stored row shape/semantics changes

// Recent contest rating-change maps (handle -> oldRating), reused when the
// unofficial standings rows are merged after the official snapshot loads.
const ratingMaps = new Map();
// Unofficial standings rows streamed from the content script, waiting to merge.
const pendingUnofficial = new Map();

const CACHE_FINISHED_MS = 7 * 24 * 60 * 60 * 1000; // finished contests are effectively immutable
const CACHE_LIVE_MS = 60 * 1000; // running contests refresh quickly
const CACHE_PARTIAL_MS = 5 * 60 * 1000; // retry contests with unresolved profiles soon
const USER_TTL_MS = 30 * 24 * 60 * 60 * 1000; // refresh ratings/countries monthly
const MAX_CACHED_CONTESTS = 1; // keep only the contest currently being viewed

// First, small profile request so the page can show standings quickly, then the
// rest in large parallel batches.
const QUICK_PROFILE_MAX_HANDLES = 1200;
const QUICK_PROFILE_MAX_CHARS = 14000;

// ---------------------------------------------------------------------------
// IndexedDB (with graceful in-memory fallback when storage is unavailable)
// ---------------------------------------------------------------------------

let dbPromise = null;
let memoryContests = new Map();
let memoryMeta = new Map();
let memoryUsers = null;
let storageWorks = true;
let cacheEpoch = 0; // bumped on clear so in-flight loads don't repopulate the cache

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("contests")) db.createObjectStore("contests");
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      if (!db.objectStoreNames.contains("users")) db.createObjectStore("users");
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch (_) {
          /* ignore */
        }
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error("IndexedDB error"));
    request.onblocked = () => reject(new Error("IndexedDB is blocked"));
  }).catch((err) => {
    dbPromise = null;
    storageWorks = false;
    throw err;
  });
  return dbPromise;
}

function idbRequest(store, mode, action) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        let tx;
        try {
          tx = db.transaction(store, mode);
        } catch (err) {
          reject(err);
          return;
        }
        const objectStore = tx.objectStore(store);
        let req;
        try {
          req = action(objectStore);
        } catch (err) {
          reject(err);
          return;
        }
        let result;
        req.onsuccess = () => {
          result = req.result;
        };
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error || req.error || new Error("IndexedDB request failed"));
        tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
      })
  );
}

async function cacheGetContest(cid) {
  if (!storageWorks) return null;
  try {
    return (await idbRequest("contests", "readonly", (s) => s.get(cid))) || null;
  } catch (_) {
    return null;
  }
}

async function cacheGetMeta(cid) {
  if (!storageWorks) return memoryMeta.get(cid) || null;
  try {
    return (await idbRequest("meta", "readonly", (s) => s.get(cid))) || null;
  } catch (_) {
    return null;
  }
}

async function cacheGetAllMeta() {
  if (!storageWorks) return Array.from(memoryMeta.values());
  try {
    return (await idbRequest("meta", "readonly", (s) => s.getAll())) || [];
  } catch (_) {
    return [];
  }
}

async function cachePutContest(data) {
  memoryContests.set(data.cid, data);
  memoryMeta.set(data.cid, metaFor(data));
  if (!storageWorks) return;
  try {
    await idbRequest("contests", "readwrite", (s) => s.put(data, data.cid));
    await idbRequest("meta", "readwrite", (s) => s.put(metaFor(data), data.cid));
  } catch (_) {
    /* in-memory copy still works for this session */
  }
}

async function cacheDeleteContest(cid) {
  memoryContests.delete(cid);
  memoryMeta.delete(cid);
  if (!storageWorks) return;
  try {
    await idbRequest("contests", "readwrite", (s) => s.delete(cid));
    await idbRequest("meta", "readwrite", (s) => s.delete(cid));
  } catch (_) {
    /* ignore */
  }
}

function metaFor(data) {
  return {
    cid: data.cid,
    fetchedAt: data.fetchedAt,
    complete: data.complete,
    phase: data.contest.phase,
    name: data.contest.name
  };
}

async function cacheGetUsers() {
  if (!storageWorks) return memoryUsers;
  try {
    return await idbRequest("users", "readonly", (s) => s.get(USER_CACHE_KEY));
  } catch (_) {
    return memoryUsers;
  }
}

async function cachePutUsers(map) {
  const entries = Array.from(map.entries());
  memoryUsers = entries;
  if (!storageWorks) return;
  try {
    await idbRequest("users", "readwrite", (s) => s.put(entries, USER_CACHE_KEY));
  } catch (_) {
    /* memory copy still optimizes this session */
  }
}

async function cacheClear() {
  cacheEpoch++;
  memoryContests = new Map();
  memoryMeta = new Map();
  memoryUsers = null;
  userMapMemory = null;
  if (!storageWorks) return;
  try {
    await Promise.all([
      idbRequest("contests", "readwrite", (s) => s.clear()),
      idbRequest("meta", "readwrite", (s) => s.clear()),
      idbRequest("users", "readwrite", (s) => s.clear())
    ]);
  } catch (_) {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

class ApiError extends Error {
  constructor(message, { status = 0, retryable = false, apiFailure = false } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.retryable = retryable;
    this.apiFailure = apiFailure;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function timedFetch(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      credentials: "omit",
      cache: "no-store",
      ...options,
      signal: controller.signal
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new ApiError("Request timed out", { retryable: true });
    }
    throw new ApiError("Network error: " + (err && err.message ? err.message : "fetch failed"), {
      retryable: true
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call a Codeforces API method, retrying rate limits, 5xx and network errors
 * with exponential backoff. Resolves with the `result` field.
 */
async function apiRaw(url, fetchOptions = {}, { retries = 3, timeoutMs = 45000 } = {}) {
  let lastErr = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await timedFetch(url, fetchOptions, timeoutMs);
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch (_) {
        json = null;
      }

      if (json && typeof json === "object") {
        if (json.status === "OK" && res.ok) return json.result;
        const comment = String(json.comment || `Codeforces returned HTTP ${res.status}`);
        const retryable =
          res.status === 429 ||
          res.status >= 500 ||
          /call limit|try again|temporar|timeout/i.test(comment);
        if (json.status === "FAILED") {
          throw new ApiError(comment, { status: res.status, retryable, apiFailure: true });
        }
      }

      const retryable = res.status === 429 || res.status >= 500;
      throw new ApiError(`Codeforces returned HTTP ${res.status}`, {
        status: res.status,
        retryable,
        apiFailure: false
      });
    } catch (err) {
      if (err instanceof ApiError && !err.retryable) throw err;
      lastErr =
        err instanceof ApiError
          ? err
          : new ApiError(err && err.message ? err.message : "Network error", { retryable: true });
    }

    if (attempt < retries) {
      const delay = Math.min(8000, 700 * 2 ** attempt) + Math.floor(Math.random() * 250);
      await sleep(delay);
    }
  }

  throw lastErr || new ApiError("Codeforces request failed");
}

// ---------------------------------------------------------------------------
// User profile cache: lowercase handle -> { c: country, r: rating, k: rank }
// ---------------------------------------------------------------------------

let userMapMemory = null;
let userMapPromise = null;

function cleanUserRecord(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  return {
    c: typeof v.c === "string" ? v.c : "",
    r: typeof v.r === "number" && Number.isFinite(v.r) ? v.r : null,
    k: typeof v.k === "string" ? v.k : "",
    t: typeof v.t === "number" && Number.isFinite(v.t) ? v.t : 0
  };
}

function isStaleUser(info) {
  return !info || !info.t || Date.now() - info.t > USER_TTL_MS;
}

async function getUserMap() {
  if (userMapMemory) return userMapMemory;
  if (!userMapPromise) {
    userMapPromise = (async () => {
      const stored = await cacheGetUsers();
      const map = new Map();
      if (Array.isArray(stored)) {
        for (const entry of stored) {
          if (!Array.isArray(entry) || entry.length < 2 || !entry[0]) continue;
          map.set(String(entry[0]), cleanUserRecord(entry[1]));
        }
      }
      userMapMemory = map;
      return map;
    })().finally(() => {
      userMapPromise = null;
    });
  }
  return userMapPromise;
}

function userRecordFromApi(user) {
  return {
    c: user && typeof user.country === "string" ? user.country.trim() : "",
    r: user && typeof user.rating === "number" && Number.isFinite(user.rating) ? user.rating : null,
    k: user && typeof user.rank === "string" ? user.rank : "",
    t: Date.now()
  };
}

/**
 * Fetch one batch of handles with a form POST. If Codeforces rejects the batch
 * (e.g. one handle in it no longer exists), split it in half and retry so a
 * single bad handle never drops a whole batch. Transient/rate-limit failures
 * leave the batch unresolved and are retried on the next load.
 */
async function fetchUserChunk(handles) {
  try {
    const result = await apiRaw(
      API_BASE + "user.info",
      {
        method: "POST",
        body: new URLSearchParams({ handles: serializeHandles(handles) })
      },
      { retries: 4, timeoutMs: 90000 }
    );
    return Array.isArray(result) ? result : [];
  } catch (err) {
    if (handles.length <= 1) return [];
    if (!(err instanceof ApiError) || err.retryable || !err.apiFailure) return [];
    // Only split when the API says something in this batch is invalid (a
    // missing/renamed-to-nothing handle or an over-long field). Other failures
    // (e.g. an API-wide rejection) would just multiply requests.
    if (!/not found|65536|too long|invalid handle/i.test(err.message)) return [];
    const mid = Math.ceil(handles.length / 2);
    const [left, right] = await Promise.all([
      fetchUserChunk(handles.slice(0, mid)),
      fetchUserChunk(handles.slice(mid))
    ]);
    return left.concat(right);
  }
}

/**
 * Fetch profiles for handles that are not in `userMap` yet. Mutates the map and
 * persists newly learned profiles. Calls `emit` with progress updates.
 *
 * The first chunk is deliberately small (quick preview); the rest are fetched
 * in large parallel batches. `onQuickDone` fires once when that first chunk is
 * available and more chunks are still in flight.
 */
async function enrichUsers(handles, userMap, emit, epoch = cacheEpoch, onQuickDone = null) {
  const seen = new Set();
  const missing = [];
  for (const raw of handles) {
    const key = String(raw).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (userMap.has(key) && !isStaleUser(userMap.get(key))) continue;
    missing.push(String(raw));
  }
  if (!missing.length) return { total: 0, resolved: 0 };

  const quick = [];
  const rest = [];
  let quickChars = 0;
  for (const handle of missing) {
    const cost = handle.length + (quick.length ? 1 : 0);
    if (
      quick.length < QUICK_PROFILE_MAX_HANDLES &&
      (quick.length === 0 || quickChars + cost <= QUICK_PROFILE_MAX_CHARS)
    ) {
      quick.push(handle);
      quickChars += cost;
    } else {
      rest.push(handle);
    }
  }

  const chunks = [];
  if (quick.length) chunks.push({ handles: quick, quick: true });
  for (const batch of chunkHandles(rest)) chunks.push({ handles: batch, quick: false });

  const total = missing.length;
  let nextChunk = 0;
  let processed = 0;
  let completedChunks = 0;
  let added = 0;
  let changed = false;

  const report = () => {
    if (!emit) return;
    emit({
      stage: "profiles",
      text: `Fetching Codeforces profiles… ${processed.toLocaleString("en-US")} / ${total.toLocaleString("en-US")}`,
      done: processed,
      total
    });
  };

  report();

  const worker = async () => {
    while (true) {
      const index = nextChunk++;
      if (index >= chunks.length) return;
      const chunk = chunks[index];
      const batch = chunk.handles;
      const users = await fetchUserChunk(batch);

      // user.info returns one entry per requested handle, in the same order.
      // If a participant renamed their handle, the entry carries the *new*
      // handle, while the contest standings still use the old one. Store both.
      for (let i = 0; i < batch.length; i++) {
        const requestedKey = batch[i].toLowerCase();
        const user = users.length === batch.length ? users[i] : null;
        if (user) {
          const record = userRecordFromApi(user);
          if (!userMap.has(requestedKey)) added++;
          userMap.set(requestedKey, record);
          changed = true;
          if (user.handle) {
            const currentKey = String(user.handle).toLowerCase();
            if (currentKey !== requestedKey) {
              if (!userMap.has(currentKey)) added++;
              userMap.set(currentKey, record);
            }
          }
        }
      }

      // Defensive fallback for an unexpected response shape: key by returned handle.
      if (users.length !== batch.length) {
        for (const user of users) {
          if (!user || !user.handle) continue;
          const key = String(user.handle).toLowerCase();
          if (!userMap.has(key)) added++;
          userMap.set(key, userRecordFromApi(user));
          changed = true;
        }
      }

      processed = Math.min(total, processed + batch.length);
      completedChunks++;

      if (
        chunk.quick &&
        completedChunks < chunks.length &&
        typeof onQuickDone === "function"
      ) {
        try {
          await onQuickDone({ done: processed, total });
        } catch (_) {
          /* preview is best-effort */
        }
      }
      report();
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(PROFILE_CONCURRENCY, chunks.length) }, () => worker())
  );

  if (changed && epoch === cacheEpoch) await cachePutUsers(userMap);
  return { total, resolved: added };
}

// ---------------------------------------------------------------------------
// Standings normalization and caching
// ---------------------------------------------------------------------------

function buildRatingMap(ratingChanges) {
  const map = new Map();
  if (!Array.isArray(ratingChanges)) return map;
  for (const change of ratingChanges) {
    if (!change || !change.handle) continue;
    const oldRating = Number(change.oldRating);
    map.set(String(change.handle).toLowerCase(), Number.isFinite(oldRating) ? oldRating : 0);
  }
  return map;
}

function rememberRatingMap(cid, map) {
  ratingMaps.set(String(cid), map);
  while (ratingMaps.size > 2) {
    const oldest = ratingMaps.keys().next().value;
    if (oldest === String(cid)) break;
    ratingMaps.delete(oldest);
  }
}

function normalizeResult(cid, apiResult, userMap, ratingMap = null) {
  const contestRaw = apiResult.contest || {};
  const problems = (apiResult.problems || []).map((p) => [
    String(p.index == null ? "" : p.index),
    String(p.name == null ? "" : p.name),
    typeof p.rating === "number" ? p.rating : null,
    typeof p.points === "number" && Number.isFinite(p.points) ? p.points : null
  ]);

  const unresolved = new Set();
  const rows = [];
  const rawRows = Array.isArray(apiResult.rows) ? apiResult.rows : [];

  rawRows.forEach((row, rowIndex) => {
    if (!row) return;
    const party = row.party || {};
    const members = [];
    for (const member of party.members || []) {
      const handle = String((member && member.handle) || "");
      if (!handle) continue;
      const key = handle.toLowerCase();
      const info = userMap.get(key);
      if (!info) unresolved.add(handle);

      // Default to the current rating (correct while a contest is running or
      // when contest.ratingChanges is unavailable). For finished contests the
      // ratingChanges map supplies the pre-contest (contest-time) rating, which
      // is what standard Codeforces standings use for handle colors.
      let rating = info && typeof info.r === "number" ? info.r : null;
      let rankTitle = info && info.k ? info.k : "";
      if (ratingMap) {
        const oldRating = ratingMap.get(key);
        if (typeof oldRating === "number" && oldRating > 0) {
          rating = oldRating;
          rankTitle = rankTitleForRating(oldRating);
        } else {
          rating = null; // unrated at the time of this contest
          rankTitle = "";
        }
      }

      members.push([handle, info && info.c ? info.c : "", rating, rankTitle]);
    }

    const rawResults = Array.isArray(row.problemResults) ? row.problemResults : [];
    const results = [];
    for (let i = 0; i < problems.length; i++) {
      const pr = rawResults[i];
      if (!pr) {
        results.push([0, 0, null]);
        continue;
      }
      results.push([
        typeof pr.points === "number" && Number.isFinite(pr.points) ? pr.points : 0,
        typeof pr.rejectedAttemptCount === "number" && Number.isFinite(pr.rejectedAttemptCount)
          ? pr.rejectedAttemptCount
          : 0,
        typeof pr.bestSubmissionTimeSeconds === "number" &&
        Number.isFinite(pr.bestSubmissionTimeSeconds)
          ? pr.bestSubmissionTimeSeconds
          : null
      ]);
    }

    const rank =
      typeof row.rank === "number" && Number.isFinite(row.rank) && row.rank > 0
        ? row.rank
        : rowIndex + 1;

    rows.push({
      rank,
      points: typeof row.points === "number" && Number.isFinite(row.points) ? row.points : 0,
      penalty: typeof row.penalty === "number" && Number.isFinite(row.penalty) ? row.penalty : null,
      participantId: party.participantId != null ? String(party.participantId) : "",
      type: Object.prototype.hasOwnProperty.call(TYPE_CODES, party.participantType)
        ? TYPE_CODES[party.participantType]
        : 4,
      members,
      teamId: party.teamId != null ? String(party.teamId) : "",
      teamName: party.teamName ? String(party.teamName) : "",
      hacks: [
        typeof row.successfulHackCount === "number" && Number.isFinite(row.successfulHackCount)
          ? row.successfulHackCount
          : 0,
        typeof row.unsuccessfulHackCount === "number" && Number.isFinite(row.unsuccessfulHackCount)
          ? row.unsuccessfulHackCount
          : 0
      ],
      results
    });
  });

  return {
    v: CONTEST_CACHE_VERSION,
    cid: String(cid),
    fetchedAt: Date.now(),
    complete: unresolved.size === 0,
    unresolved: Array.from(unresolved),
    contest: {
      id: Number(contestRaw.id == null ? cid : contestRaw.id),
      name: String(contestRaw.name || `Contest ${cid}`),
      type: String(contestRaw.type || "ICPC").toUpperCase(),
      phase: String(contestRaw.phase || ""),
      durationSeconds:
        typeof contestRaw.durationSeconds === "number" ? contestRaw.durationSeconds : 0,
      startTimeSeconds:
        typeof contestRaw.startTimeSeconds === "number" ? contestRaw.startTimeSeconds : 0,
      frozen: Boolean(contestRaw.frozen)
    },
    problems,
    rows
  };
}

function cacheTtl(meta) {
  if (!meta || !meta.complete) return CACHE_PARTIAL_MS;
  return meta.phase === "FINISHED" ? CACHE_FINISHED_MS : CACHE_LIVE_MS;
}

async function getFreshCachedContest(cid) {
  const meta = await cacheGetMeta(cid);
  if (!meta) return null;
  if (Date.now() - Number(meta.fetchedAt || 0) > cacheTtl(meta)) return null;
  const cached = await cacheGetContest(cid);
  if (!cached || cached.v !== CONTEST_CACHE_VERSION) return null; // refetch contests cached by older versions
  return cached;
}

async function pruneCache(keepCid) {
  try {
    const metas = await cacheGetAllMeta();
    if (!metas.length) return;
    metas.sort((a, b) => Number(b.fetchedAt || 0) - Number(a.fetchedAt || 0));
    const now = Date.now();
    const remove = [];
    for (let i = 0; i < metas.length; i++) {
      const meta = metas[i];
      const expiredFinished =
        meta.complete &&
        meta.phase === "FINISHED" &&
        now - Number(meta.fetchedAt || 0) > CACHE_FINISHED_MS;
      if ((i >= MAX_CACHED_CONTESTS || expiredFinished) && meta.cid !== keepCid) {
        remove.push(meta.cid);
      }
    }
    for (const cid of remove) await cacheDeleteContest(cid);
  } catch (_) {
    /* pruning is best-effort */
  }
}

/** Keep only one contest in the cache: either `keepCid` or the newest one. */
async function deleteContestsExcept(keepCid) {
  try {
    let metas = await cacheGetAllMeta();
    if (!metas.length) return;
    if (keepCid) {
      for (const meta of metas) {
        if (meta.cid !== keepCid) await cacheDeleteContest(meta.cid);
      }
      return;
    }
    metas.sort((a, b) => Number(b.fetchedAt || 0) - Number(a.fetchedAt || 0));
    for (let i = 1; i < metas.length; i++) await cacheDeleteContest(metas[i].cid);
  } catch (_) {
    /* cleanup is best-effort */
  }
}

async function saveContest(data) {
  await cachePutContest(data);
  await pruneCache(data.cid);
}

// ---------------------------------------------------------------------------
// Unofficial participants (unrated + out-of-competition)
// ---------------------------------------------------------------------------

function normalizeUnofficialRow(hr, userMap, ratingMap, problemCount) {
  const type = hr.type === 2 ? 2 : 0;
  const members = [];
  for (const rawHandle of hr.handles || []) {
    const handle = String(rawHandle || "");
    if (!handle) continue;
    const key = handle.toLowerCase();
    const info = userMap.get(key);
    let rating = null;
    let rankTitle = "";
    if (type === 2 || !ratingMap) {
      // Out-of-competition participants do not get rating changes and show
      // their current rating color in the unofficial standings.
      rating = info && typeof info.r === "number" ? info.r : null;
      rankTitle = info && info.k ? info.k : "";
    } else {
      // Contestants use their rating at contest time (oldRating); oldRating 0
      // means they were unrated in this round.
      const oldRating = ratingMap.get(key);
      if (typeof oldRating === "number" && oldRating > 0) {
        rating = oldRating;
        rankTitle = rankTitleForRating(oldRating);
      }
    }
    members.push([handle, info && info.c ? info.c : "", rating, rankTitle]);
  }
  if (!members.length && !hr.teamName) return null;

  const results = [];
  for (let i = 0; i < problemCount; i++) {
    const raw = (hr.results || [])[i];
    if (!Array.isArray(raw)) {
      results.push([0, 0, null]);
      continue;
    }
    const points = Number(raw[0]);
    const rejected = Number(raw[1]);
    const time = raw[2];
    results.push([
      Number.isFinite(points) && points > 0 ? points : 0,
      Number.isFinite(rejected) && rejected > 0 ? Math.floor(rejected) : 0,
      typeof time === "number" && Number.isFinite(time) && time >= 0 ? time : null
    ]);
  }
  const hacks = Array.isArray(hr.hacks) ? hr.hacks : [0, 0];
  return {
    rank: 0,
    points: Number.isFinite(Number(hr.points)) ? Number(hr.points) : 0,
    penalty:
      hr.penalty == null || !Number.isFinite(Number(hr.penalty)) ? null : Number(hr.penalty),
    participantId: String(hr.participantId),
    type,
    members,
    teamId: hr.teamId ? String(hr.teamId) : "",
    teamName: hr.teamName ? String(hr.teamName) : "",
    hacks: [Number(hacks[0]) || 0, Number(hacks[1]) || 0],
    results
  };
}

/**
 * Merge the parsed "show unofficial" rows into the cached official snapshot.
 * Official rows keep their API data (exact submission seconds, hacks, ...) and
 * only take the unified rank; unrated/out-of-competition rows are normalized
 * and inserted at their standings position.
 */
async function mergeUnofficial(cid) {
  cid = String(cid);
  const htmlRows = pendingUnofficial.get(cid) || [];
  if (!htmlRows.length) throw new Error("No unofficial standings data");

  const snapshot = await cacheGetContest(cid);
  if (!snapshot) throw new Error("Contest snapshot not found");
  if (snapshot.unofficial === true) return snapshot;

  const officialRows = Array.isArray(snapshot.rows) ? snapshot.rows : [];
  const officialByPid = new Map();
  for (const row of officialRows) {
    if (row && row.participantId) officialByPid.set(String(row.participantId), row);
  }

  const htmlByPid = new Map();
  htmlRows.forEach((hr, order) => {
    if (!hr || !hr.participantId) return;
    const pid = String(hr.participantId);
    if (htmlByPid.has(pid)) return;
    htmlByPid.set(pid, { row: hr, order });
  });
  if (!htmlByPid.size) throw new Error("No unofficial standings data");

  const userMap = await getUserMap();
  const hiddenHandles = [];
  for (const pid of htmlByPid.keys()) {
    if (officialByPid.has(pid)) continue;
    const hr = htmlByPid.get(pid).row;
    for (const handle of hr.handles || []) {
      if (handle) hiddenHandles.push(String(handle));
    }
  }
  if (hiddenHandles.length) {
    await enrichUsers(hiddenHandles, userMap, null, cacheEpoch);
  }

  let ratingMap = ratingMaps.get(cid) || null;
  if (!ratingMap) {
    try {
      const changes = await apiRaw(
        API_BASE + "contest.ratingChanges?contestId=" + encodeURIComponent(cid),
        {},
        { retries: 2, timeoutMs: 60000 }
      );
      const map = buildRatingMap(changes);
      if (map.size) {
        ratingMap = map;
        rememberRatingMap(cid, map);
      }
    } catch (_) {
      ratingMap = null;
    }
  }

  const problemCount = (snapshot.problems || []).length;
  const merged = [];
  const usedOfficial = new Set();
  let added = 0;
  const orderedHtml = Array.from(htmlByPid.values()).sort((a, b) => a.order - b.order);
  for (const entry of orderedHtml) {
    const pid = String(entry.row.participantId);
    const tie = String(entry.row.rank);
    const official = officialByPid.get(pid);
    if (official) {
      official._tie = tie;
      merged.push(official);
      usedOfficial.add(pid);
    } else {
      const row = normalizeUnofficialRow(entry.row, userMap, ratingMap, problemCount);
      if (row) {
        row._tie = tie;
        merged.push(row);
        added++;
      }
    }
  }
  // Official rows missing from the HTML pages (should be rare) go last.
  for (const official of officialRows) {
    if (usedOfficial.has(String(official.participantId))) continue;
    official._tie = "api:" + String(official.rank);
    merged.push(official);
  }
  if (!added) {
    // Nothing new: keep the snapshot as official-only but avoid refetching on
    // every visit by marking the merge as done.
    const unchanged = {
      ...snapshot,
      unofficial: true,
      unofficialAt: Date.now(),
      fetchedAt: Date.now()
    };
    delete unchanged.unofficialFailedAt;
    await saveContest(unchanged);
    return unchanged;
  }

  // Re-number global ranks: virtual/practice rows were dropped, but Codeforces
  // tie groups (same HTML rank) are preserved.
  let currentRank = 0;
  let previousTie = null;
  merged.forEach((row, index) => {
    const tie = row._tie == null ? "" : String(row._tie);
    if (tie !== previousTie) {
      currentRank = index + 1;
      previousTie = tie;
    }
    row.rank = currentRank;
    delete row._tie;
  });

  const next = {
    ...snapshot,
    v: CONTEST_CACHE_VERSION,
    rows: merged,
    unofficial: true,
    unofficialAt: Date.now(),
    fetchedAt: Date.now()
  };
  delete next.unofficialFailedAt;
  await saveContest(next);
  return next;
}

async function markUnofficialFailed(cid) {
  cid = String(cid);
  const snapshot = await cacheGetContest(cid);
  if (!snapshot || snapshot.unofficial === true) return false;
  snapshot.unofficialFailedAt = Date.now();
  await cachePutContest(snapshot);
  return true;
}

async function doLoadContest(cid, force, emit, priorityHandle = "") {
  if (!normalizeContestId(cid)) throw new ApiError("Invalid contest id");
  cid = String(cid);

  // Only one contest snapshot is kept at a time; remove cached contests for
  // other rounds before loading this one (the shared profile cache stays).
  await deleteContestsExcept(cid);

  if (!force) {
    const cached = await getFreshCachedContest(cid);
    if (cached) return cached;
  }

  const epoch = cacheEpoch;
  const userMap = await getUserMap();

  emit({ stage: "standings", text: "Loading contest standings…", done: 0, total: 0 });
  const apiResult = await apiRaw(
    API_BASE + "contest.standings?contestId=" + encodeURIComponent(cid),
    {},
    { retries: 3, timeoutMs: 60000 }
  );

  if (!apiResult || typeof apiResult !== "object" || !Array.isArray(apiResult.rows)) {
    throw new ApiError("Unexpected response from Codeforces");
  }

  // For finished contests, fetch the official rating changes in parallel with
  // profile batches. `oldRating` is the rating participants had during the
  // contest, which is what standard Codeforces standings use for rank colors.
  // Running/unrated contests fall back to current ratings.
  const contestPhase = String((apiResult.contest && apiResult.contest.phase) || "").toUpperCase();
  const ratingPromise =
    contestPhase === "FINISHED"
      ? apiRaw(
          API_BASE + "contest.ratingChanges?contestId=" + encodeURIComponent(cid),
          {},
          { retries: 2, timeoutMs: 60000 }
        ).catch(() => null)
      : Promise.resolve(null);

  let ratingMap = null;
  const applyRatingChanges = (ratingChanges) => {
    if (ratingMap) return;
    const map = buildRatingMap(ratingChanges);
    if (map.size) {
      ratingMap = map;
      rememberRatingMap(cid, map);
    }
  };

  const handles = [];
  const seen = new Set();
  for (const row of apiResult.rows) {
    const members = (row && row.party && row.party.members) || [];
    for (const member of members) {
      const handle = member && member.handle;
      if (!handle) continue;
      const key = String(handle).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      handles.push(String(handle));
    }
  }

  const missing = handles.filter((handle) => {
    const info = userMap.get(handle.toLowerCase());
    return !info || isStaleUser(info);
  });
  if (missing.length) {
    // Resolve the logged-in user first so country/region auto-detection also
    // works for the early preview.
    const priorityKey = String(priorityHandle || "").toLowerCase();
    if (priorityKey) {
      const priorityIndex = missing.findIndex((handle) => handle.toLowerCase() === priorityKey);
      if (priorityIndex > 0) {
        const [priority] = missing.splice(priorityIndex, 1);
        missing.unshift(priority);
      }
    }

    emit({
      stage: "profiles",
      text: "Fetching Codeforces profiles…",
      done: 0,
      total: missing.length
    });
    await enrichUsers(missing, userMap, emit, epoch, async ({ done, total }) => {
      if (epoch !== cacheEpoch) return;
      applyRatingChanges(await ratingPromise);
      let hasResolvedProfile = false;
      for (const handle of handles) {
        if (userMap.has(handle.toLowerCase())) {
          hasResolvedProfile = true;
          break;
        }
      }
      if (!hasResolvedProfile) return;
      const partial = normalizeResult(cid, apiResult, userMap, ratingMap);
      partial.unresolved = [];
      emit({ stage: "partial", data: partial, done, total });
    });
  }

  emit({ stage: "finalize", text: "Building country standings…", done: 0, total: 0 });
  applyRatingChanges(await ratingPromise);
  const data = normalizeResult(cid, apiResult, userMap, ratingMap);
  if (epoch === cacheEpoch) await saveContest(data);
  emit({ stage: "done", text: "Done", done: 1, total: 1 });
  return data;
}

// De-duplicate simultaneous loads of the same contest (e.g. two tabs).
const inFlight = new Map();

function loadContest(cid, { force = false, onProgress = null, priorityHandle = "" } = {}) {
  const key = String(cid);
  let flight = inFlight.get(key);

  if (!flight) {
    const listeners = new Set();
    const emit = (update) => {
      for (const listener of Array.from(listeners)) {
        try {
          listener(update);
        } catch (_) {
          /* ignore listener errors */
        }
      }
    };
    const promise = doLoadContest(key, force, emit, priorityHandle).finally(() => {
      const current = inFlight.get(key);
      if (current && current.promise === promise) inFlight.delete(key);
    });
    flight = { promise, listeners };
    inFlight.set(key, flight);
  }

  if (onProgress) flight.listeners.add(onProgress);
  return flight.promise;
}

// ---------------------------------------------------------------------------
// User-facing error messages
// ---------------------------------------------------------------------------

function friendlyError(err) {
  const raw = String((err && err.message) || err || "Unknown error");
  if (/call limit|too many requests/i.test(raw)) {
    return "Codeforces is rate-limiting requests right now. Wait a few seconds and try again.";
  }
  if (/not found|does not exist|no such contest/i.test(raw)) {
    return "Contest not found. Check that the contest link is correct.";
  }
  if (/timed out|timeout|abort/i.test(raw)) {
    return "Codeforces took too long to respond. Check your connection and try again.";
  }
  if (/network|failed to fetch/i.test(raw)) {
    return "Couldn't reach Codeforces. Check your internet connection and try again.";
  }
  if (/access denied|private|unauthorized|authenticated|only.*available|not available|not public/i.test(raw)) {
    return "This contest's standings aren't publicly available. It may not exist, be private, be a gym/mashup, or the contest may not have started yet.";
  }
  return "Couldn't load standings: " + raw;
}

// ---------------------------------------------------------------------------
// Extension event handlers
// ---------------------------------------------------------------------------

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "cfcs-load") return;
  let closed = false;
  port.onDisconnect.addListener(() => {
    closed = true;
  });

  port.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "load") return;
    const send = (payload) => {
      if (closed) return;
      try {
        port.postMessage(payload);
      } catch (_) {
        closed = true;
      }
    };

    loadContest(msg.contestId, {
      force: Boolean(msg.force),
      priorityHandle: String(msg.priorityHandle || ""),
      onProgress: (update) => {
        if (update.stage === "partial") {
          send({ type: "partial", data: update.data, done: update.done || 0, total: update.total || 0 });
        } else {
          send({ type: "progress", ...update });
        }
      }
    })
      .then((data) => send({ type: "result", data }))
      .catch((err) => send({ type: "error", error: friendlyError(err) }));
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return undefined;

  (async () => {
    switch (msg.type) {
      case "getUserCountry": {
        const handle = String(msg.handle || "").trim();
        if (!handle) return { country: "" };
        const key = handle.toLowerCase();
        const userMap = await getUserMap();
        let info = userMap.get(key);
        if (isStaleUser(info)) {
          let users = [];
          try {
            users = await fetchUserChunk([handle]);
          } catch (_) {
            users = [];
          }
          if (users.length) {
            const user = users[0];
            info = userRecordFromApi(user);
            userMap.set(key, info);
            await cachePutUsers(userMap);
          }
        }
        return { country: info ? info.c : "" };
      }

      case "unofficialBegin": {
        const cid = normalizeContestId(msg.contestId);
        if (!cid) return { ok: false, error: "Invalid contest id" };
        pendingUnofficial.clear();
        pendingUnofficial.set(String(cid), []);
        return { ok: true };
      }

      case "unofficialChunk": {
        const cid = normalizeContestId(msg.contestId);
        if (!cid || !Array.isArray(msg.rows)) return { ok: false, error: "Invalid unofficial rows" };
        const list = pendingUnofficial.get(String(cid)) || [];
        for (const row of msg.rows) list.push(row);
        pendingUnofficial.set(String(cid), list);
        return { ok: true, count: list.length };
      }

      case "unofficialFinish": {
        const cid = normalizeContestId(msg.contestId);
        if (!cid) return { ok: false, error: "Invalid contest id" };
        try {
          const data = await mergeUnofficial(String(cid));
          return { ok: true, data };
        } catch (err) {
          return { ok: false, error: friendlyError(err) };
        } finally {
          pendingUnofficial.delete(String(cid));
        }
      }

      case "unofficialFailed": {
        const cid = normalizeContestId(msg.contestId);
        if (!cid) return { ok: false };
        const marked = await markUnofficialFailed(String(cid));
        return { ok: true, marked };
      }

      case "getStats": {
        await deleteContestsExcept(null);
        const metas = await cacheGetAllMeta();
        const userMap = await getUserMap();
        return { contests: metas.length, users: userMap.size };
      }

      case "clearCache": {
        inFlight.clear();
        pendingUnofficial.clear();
        ratingMaps.clear();
        await cacheClear();
        return { ok: true };
      }

      default:
        return { error: "Unknown message" };
    }
  })()
    .then((response) => sendResponse(response))
    .catch((err) => sendResponse({ error: friendlyError(err) }));

  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(
    ["defaultCountry", "lastCountry", "defaultView", "lastRegion"],
    (values) => {
      void chrome.runtime.lastError;
      const next = {};
      if (typeof values.defaultCountry !== "string") next.defaultCountry = "";
      if (typeof values.lastCountry !== "string") next.lastCountry = "";
      if (values.defaultView !== "country" && values.defaultView !== "region") {
        next.defaultView = "country";
      }
      if (typeof values.lastRegion !== "string") next.lastRegion = "";
      if (Object.keys(next).length) chrome.storage.local.set(next);
    }
  );
});

// Tidy up caches left by older versions that stored up to 8 contests.
void deleteContestsExcept(null);
