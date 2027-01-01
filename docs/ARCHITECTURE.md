# Architecture

This document explains how **Codeforces Country & Region Standings** is structured, how
data moves between the browser extension's contexts, and the design decisions behind its
speed and Codeforces-native behavior.

## Design goals

1. **No build step, no dependencies, no backend.** The extension is plain JavaScript
   (ES2022) loaded directly by Chromium as Manifest V3 files. Everything used for country
   names, ICPC regions, icons, and flags is bundled in the repository.
2. **Do nothing until asked.** Opening a normal standings page only injects a menu tab.
   API calls, IndexedDB work, and UI rendering start only when the user opens
   **Country & Region**.
3. **Fast first paint, exact final data.** A small "quick" profile batch resolves the top
   of the standings first and renders a usable preview; the remaining profiles stream in
   behind a progress strip and settle to exact totals without a reload.
4. **Respect Codeforces.** Country/region classification is local. Submission history and
   source code use Codeforces' own popups, endpoints, and CSRF handling instead of
   reimplementing them.
5. **Minimal permissions and privacy.** Only `storage` and `https://codeforces.com/*` are
   requested. There is no telemetry and no third-party network traffic.

## High-level view

```mermaid
flowchart LR
    subgraph Page["codeforces.com/contest/ID/standings"]
        MAIN["MAIN world<br/>src/history-bridge.js"]
        ISO["Isolated world<br/>src/data/countries.js<br/>src/data/regions.js<br/>src/lib.js<br/>src/content.js + content.css"]
        ISO <-->|"window.postMessage<br/>{ __cfcsStandings: 'history' }"| MAIN
    end

    subgraph Extension["Extension contexts"]
        SW["Service worker<br/>src/background.js<br/>(+ src/lib.js via importScripts)"]
        POPUP["Toolbar popup<br/>src/popup/popup.html|css|js"]
        IDB[("IndexedDB<br/>cfcs-db")]
        STORAGE[("chrome.storage.local")]
    end

    CFAPI["Codeforces API<br/>contest.standings<br/>contest.ratingChanges<br/>user.info"]
    CFDATA["Codeforces /data endpoints<br/>(via MAIN world)"]

    ISO -->|"runtime.connect('cfcs-load')<br/>load / partial / progress / result / error"| SW
    ISO -->|"runtime.sendMessage<br/>getUserCountry"| SW
    POPUP -->|"runtime.sendMessage<br/>getStats / clearCache"| SW
    POPUP <-->|"defaults + pageSize"| STORAGE
    ISO <-->|"lastCountry / lastRegion / pageSize"| STORAGE
    SW <--> IDB
    SW -->|"fetch()"| CFAPI
    MAIN -->|"jQuery AJAX (form POST)"| CFDATA
```

## Repository layout

```text
manifest.json                 Manifest V3 definition (loads everything below)
src/
  background.js               Service worker: API client, batching, cache, progress
  content.js                  Standings page UI: tab, panel, tables, search, pager
  content.css                 Styles for the injected UI
  history-bridge.js           MAIN-world bridge for native history/source popups
  lib.js                      Shared pure helpers (loadable in browser and Node)
  data/
    countries.js              205 Codeforces country names + flag codes
    regions.js                8 ICPC regions, country mapping, alias helpers
  popup/
    popup.html|css|js         Toolbar popup (current tab, defaults, cache)
assets/
  icons/                      Extension icons (16/32/48/128) + ACPC.png
  flags/                      205 bundled 24x24 PNG flags (<code>.png)
tests/
  lib.test.mjs                Unit tests for shared helpers
  regions.test.mjs            Unit tests for regions, mapping, aliases
  flags.test.mjs              Unit tests for flag coverage and image headers
scripts/
  validate.mjs                Manifest, dataset, flag and metadata validation
  package.mjs                 Zero-dependency deterministic ZIP builder
docs/
  ARCHITECTURE.md             This document
  screenshots/                Images used by the README / docs
.github/                      CI/release workflows, templates, dependabot
```

## Runtime components

### 1. Manifest (`manifest.json`)

- `permissions: ["storage"]`, `host_permissions: ["https://codeforces.com/*"]`.
- `background.service_worker` → `src/background.js` (classic worker, uses
  `importScripts(chrome.runtime.getURL("src/lib.js"))`).
- Content script bundle 1 (isolated world): `src/data/countries.js`,
  `src/data/regions.js`, `src/lib.js`, `src/content.js`; CSS `src/content.css`.
  Scripts execute in the listed order, so `CFCS_COUNTRIES`, `CFCS_COUNTRY_CODES`,
  `CFCSRegionLib`, and `CFCSLib` are available on `self` before `content.js` runs.
- Content script bundle 2 (`world: "MAIN"`): `src/history-bridge.js`. Chrome 111+ is
  required for this field.
- `web_accessible_resources`: `assets/icons/ACPC.png` and `assets/flags/*.png` for
  `https://codeforces.com/*`, so the panel can render extension-local images on the page.
- `action.default_popup` → `src/popup/popup.html`.

### 2. Service worker (`src/background.js`)

The worker is the only context that talks to the Codeforces API and IndexedDB.

| Responsibility | Implementation |
| --- | --- |
| Standings | One `GET /api/contest.standings?contestId=<id>` |
| Contest-time ratings | For `FINISHED` contests, one `GET /api/contest.ratingChanges?contestId=<id>` in parallel with profiles |
| Profiles | Batched form `POST /api/user.info` (`handles` field, `;`-separated) |
| Batching | Quick batch ≤ 1,200 handles / 14,000 chars; large batches ≤ 10,000 handles / 65,000 chars, 4 concurrent |
| Resilience | Retries with exponential backoff on 429/5xx/network errors; a rejected large batch is split in half to isolate a bad handle |
| De-duplication | Concurrent loads of the same contest share one in-flight promise; a `cacheEpoch` counter discards work started before **Clear cache** |
| Normalization | Produces the compact contest snapshot described below |

`user.info` returns records in request order, except renamed handles are returned under
their new name. The worker zips results back to the requested handles so old contest rows
still receive their country/rating.

#### Normalized contest snapshot

```js
{
  v: 3,                         // CONTEST_CACHE_VERSION
  cid: "2000",
  fetchedAt: 1700000000000,
  complete: true,               // false if any profile could not be resolved
  unresolved: [],               // handles still missing a profile
  contest: { id, name, type, phase, durationSeconds, startTimeSeconds, frozen },
  problems: [[index, name, rating, points], ...],
  rows: [{
    rank, points, penalty, participantId, type,
    members: [[handle, country, ratingAtContestOrNull, rankTitle], ...],
    teamId, teamName,
    hacks: [successful, unsuccessful],
    results: [[points, rejectedAttempts, bestTimeSeconds], ...]
  }, ...]
}
```

- `type` is an index into `TYPE_CODES` (`CONTESTANT`, `VIRTUAL`, `OUT_OF_COMPETITION`,
  `PRACTICE`, `MANAGER`).
- `members[i][2]` is the **contest-time rating**: for finished contests it is the
  `oldRating` from `contest.ratingChanges`; a participant missing from a non-empty
  rating-changes list has `null` (unrated at contest time). For running contests, unrated
  rounds, or failed rating-change requests it falls back to the current rating from
  `user.info`. `rankTitleForRating()` maps the rating to the detailed Codeforces rank title.

#### Messaging protocol

Long-lived port **`cfcs-load`** (content script → worker):

| Direction | Message | Meaning |
| --- | --- | --- |
| → | `{ type: "load", contestId, force, priorityHandle }` | Start (or force-refresh) a contest |
| ← | `{ type: "progress", stage: "standings" \| "profiles" \| "finalize", text, done, total }` | Status line text |
| ← | `{ type: "partial", data, done, total }` | Early preview snapshot (only the quick batch is resolved) |
| ← | `{ type: "result", data }` | Final, normalized snapshot (possibly from cache) |
| ← | `{ type: "error", error }` | Friendly error text |

One-shot messages (`chrome.runtime.sendMessage`):

| Sender | Message | Response |
| --- | --- | --- |
| Content | `{ type: "getUserCountry", handle }` | `{ country }` — resolves the logged-in handle's profile country, using cache or a single `user.info` lookup |
| Popup | `{ type: "getStats" }` | `{ contests, users }` — prunes stale contests first |
| Popup | `{ type: "clearCache" }` | `{ ok: true }` — clears IndexedDB and in-memory caches, bumps `cacheEpoch` |

#### Caching

IndexedDB database **`cfcs-db`** (version 1) with three object stores:

| Store | Key | Value | TTL |
| --- | --- | --- | --- |
| `contests` | contest id | Full normalized snapshot | Finished: 7 days · Running: 60 s · Incomplete: 5 min |
| `meta` | contest id | `{ cid, fetchedAt, complete, phase, name }` | Used for TTL and pruning |
| `users` | `"map"` | `Array<[lowercaseHandle, { c, r, k, t? }]>` | 30 days per record |

- **Single-contest cache:** `MAX_CACHED_CONTESTS = 1`. Loading contest B deletes any other
  contest snapshot and metadata before loading B; legacy multi-contest entries are pruned
  on startup and when the popup opens.
- **Profile cache:** shared across contests and keyed by lowercase handle; entries hold
  country (`c`), current rating (`r`), rank title (`k`), and timestamp (`t`).
- **Versioning:** snapshots with `v !== CONTEST_CACHE_VERSION` are ignored and refetched
  once. Profiles are reused, so the refetch only needs standings (+ rating changes).
- **Fallback:** if IndexedDB is unavailable (for example in a restricted profile), the
  worker transparently keeps `Map`-based in-memory caches for the session.

### 3. Content script (`src/content.js` + `src/content.css`)

The content script owns everything the user sees on a standings page:

- **Entry point:** it only injects the **Country & Region** tab into the standings menu
  on load. Opening the tab (or arriving with `?cs=country`) mounts the panel.
- **State:** `mode` (`country` / `region`), selected `country` / `region`, `page`,
  `pageSize` (default **30**, options 30/50/100/200), `search`, the latest snapshot, and
  `settings` (from `chrome.storage.local`).
- **Local computations (no API calls):**
  - Map every row's members to countries and to ICPC regions via `CFCSRegionLib`.
  - Rank rows inside the classification (`#`), keep the global rank, render the country
    column in region view, and format ICPC-style (`+`, `+k`, `-k`, penalty) or
    CF-style (points, hacks, max-score subheaders) cells.
  - Compute first solvers per problem with `CFCSLib.computeFirstSolvers(rows, n)` over
    the **entire** classification, highlight those cells dark green, and render their
    handles (or team names) in a second `<thead>` row under each problem column, linking
    to `/profile/<handle>` (or `/team/<id>`), with `—` for unsolved problems. The row is
    hidden while data is partial.
  - Search by handle, paginate, and sync `?cs=country&country=...&page=...` /
    `?cs=country&view=region&region=...&page=...` in the URL.
- **Progressive rendering:** the first `partial` snapshot shows provisional counts with
  `+` and a progress strip; when `result` arrives, the table updates in place while
  preserving the selected classification, search text and requested page.
- **Assets:** flags and the ACPC logo are resolved through `chrome.runtime.getURL(...)`
  (`assets/flags/<code>.png`, `assets/icons/ACPC.png`) and rendered with `<img>`.
- **Header branding:** the globe tile by default; the ACPC logo for the ACPC region; the
  selected country's flag in Country view.
- **Resolution order** when opening without explicit URL parameters:
  - Country: popup default country → logged-in profile country → last viewed country →
    prompt.
  - Region: popup default country's region → logged-in profile country's region → last
    viewed region → last country's region → prompt.
- **Popups:** rows carry `participantid` and `contestid`, and every problem cell carries
  `data-cfcs-problem` (the problem index, e.g. `A`, `B`, `A1`). Clicking a green score,
  double-clicking or Ctrl+clicking a problem cell posts a message to the main-world bridge.
  No internal `problemId` harvesting is needed: the bridge requests the participant's
  contest history and filters per-problem popups by the problem link inside each event,
  which works regardless of how the native standings table is laid out.

### 4. Main-world bridge (`src/history-bridge.js`)

Runs in Codeforces' page context (`world: "MAIN"`), so it can use the site's own jQuery,
facebox, templates (`.history-div`, `.source-popup`), CSRF token, `/data/standings`,
`/data/submitSource`, and (when present) native `showSubmissionSourceCode`.

The isolated content script sends:

```js
window.postMessage({
  __cfcsStandings: "history",
  kind: "problem" | "contestant",
  participantId, problemIndex, contestId, loggedIn
}, "*")
```

The bridge validates `event.source === window`, the `__cfcsStandings` marker, numeric
participant/contest ids and the problem index, POSTs `{ participantId }` to
`/data/standings` with the CSRF token, filters events for `problem` requests by their
`problem` link (`A`, `B`, …), and renders the popup the same way Codeforces' native scripts
do: `ROOM` events (the `00:00:00` entry that starts every response) are skipped in
per-problem history and shown as *"Participant has been assigned to the room X"* in
contestant history; `SUBMIT`, `PROBLEM_LOCK`, `CHALLENGE_BY_PARTY`, and
`CHALLENGE_FOR_PARTY` events are rendered with their verdicts and submission/challenge
links; and a response with no displayable events shows *"No submissions for this
problem."* instead of a bare timestamp. Clicking a submission ID
inside that popup opens the source view through the bridge itself. If Codeforces rejects
`/data/submitSource` for anonymous users, it shows a login hint instead of failing
silently. It avoids inline script injection and `eval`, so it works under Codeforces'
Content Security Policy.

### 5. Popup (`src/popup/`)

- Shows the active tab's contest when it is a Codeforces contest/standings page, with an
  **Open Country & Region** button.
- Stores `defaultView` (`country` / `region`) and `defaultCountry` (`""` = auto-detect) in
  `chrome.storage.local`.
- Displays cache stats from the worker and clears cached data.

## Datasets and assets

- `src/data/countries.js` — `self.CFCS_COUNTRIES` (205 names, sorted) and
  `self.CFCS_COUNTRY_CODES` (name → two-letter flag code).
- `src/data/regions.js` — `self.CFCS_ICPC_REGIONS` (8 ICPC regions) and
  `self.CFCSRegionLib` with `get`, `regionForCountry`, `canonical`, and alias helpers.
  Five uninhabited territories are intentionally unmapped: Antarctica, British Indian
  Ocean Territory, Heard Island and McDonald Islands, South Georgia and the South Sandwich
  Islands, and United States Minor Outlying Islands.
- `assets/flags/` — one 24×24 PNG per country code (205 files, ~144 KiB total), all
  bundled locally. Most come from Codeforces' own 24×24 flag set; modern flags missing
  from that set (CW, XK, SX, SS) are normalized from flagcdn; the historical
  Serbia and Montenegro flag is generated locally.
- `assets/icons/` — 16/32/48/128 px extension icons and `ACPC.png` for ACPC branding.

`scripts/validate.mjs` enforces that every manifest reference exists, every country has a
valid code and a 24×24 PNG flag, every country is mapped to at most one region, and the
expected set of unmapped territories is unchanged.

## Progressive loading sequence

1. User opens the panel. The content script starts a `cfcs-load` port and sends
   `{ type: "load", contestId, force, priorityHandle }`.
2. Worker returns a fresh cached snapshot immediately if one exists (TTL by contest phase
   and completeness) — no network calls.
3. Otherwise it deletes other cached contests, fetches `contest.standings`, and (if the
   contest is `FINISHED`) starts `contest.ratingChanges` in parallel.
4. Missing profiles are split into a **quick batch** (top standings rows + the user's own
   handle) and **large batches**.
5. When the quick batch (and rating changes, when requested) resolves, the worker emits
   `partial` with the rows resolved so far. The content script renders a preview with
   `N+ participants` and a **"Loading remaining Codeforces profiles… X%"** strip.
6. Large batches run 4 at a time. Progress updates emit `progress` messages.
7. When all batches finish, the worker normalizes the full snapshot, saves it to IndexedDB
   only if complete, and emits `result`. The table updates in place to exact counts and
   final first-solver handles and highlights.
8. Manual **Refresh** bypasses the cache, skips the early preview flicker, and replaces
   the snapshot when final data arrives.

## Security considerations

- No `eval`, `new Function`, inline `<script>` injection, or remote code loading.
- The main-world bridge only reacts to messages where `event.source === window` and
  `event.data.__cfcsStandings === "history"`; it opens Codeforces' own popups using the
  page's CSRF token. No extension privileges are exposed to page scripts.
- API responses are treated as untrusted data: text is rendered with `textContent` /
  DOM builder helpers. `innerHTML` is used only for the extension's own static inline SVG
  icon table.
- Only `storage` and `https://codeforces.com/*` permissions are requested; the extension
  makes no requests to any other origin.

## Build, validation and release

- `npm run validate` → `scripts/validate.mjs`: manifest references, dataset consistency,
  flag dimensions/PNG signature, required repository files.
- `npm test` → `node --test`: unit tests for `src/lib.js`, region mapping/aliases, and
  flag coverage.
- `npm run package` → `scripts/package.mjs`: deterministic zero-dependency ZIP writer
  producing `dist/codeforces-country-region-standings-v<version>.zip` containing
  `manifest.json`, `src/`, `assets/`, `README.md`, `CHANGELOG.md`, and `LICENSE` at the
  archive root.
- `.github/workflows/ci.yml`: runs validation, tests, packaging, and archive verification
  on Node 20/22/24 for pushes to `main`/`develop` and pull requests.
- `.github/workflows/release.yml`: triggered by `v*.*.*` tags; verifies the tag matches
  `manifest.json`, re-runs checks, packages, and creates a GitHub Release with generated
  notes and the zip attached.
