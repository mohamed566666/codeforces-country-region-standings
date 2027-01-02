<div align="center">

# Codeforces Country & Region Standings

**Country and ICPC region rankings for Codeforces contest standings — for all rated, unrated and out-of-competition participants, with flags, contest-time rank colors, first-solver handles and highlights, progressive loading, and native submission popups.**

[![CI](https://github.com/mohamed566666/codeforces-country-region-standings/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mohamed566666/codeforces-country-region-standings/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/mohamed566666/codeforces-country-region-standings?display_name=tag&sort=semver)](https://github.com/mohamed566666/codeforces-country-region-standings/releases/latest)
[![License: MIT](https://img.shields.io/github/license/mohamed566666/codeforces-country-region-standings)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)](manifest.json)
[![Chrome 111+](https://img.shields.io/badge/Chrome%20%2F%20Edge-111%2B-3C8C40?logo=googlechrome&logoColor=white)](#requirements)

[Features](#features) · [Screenshots](#screenshots) · [Installation](#installation) · [Usage](#usage) · [ICPC regions](#icpc-regions) · [How it works](#how-it-works) · [Development](#development) · [Contributing](#contributing)

</div>

**Codeforces Country & Region Standings** is a lightweight Chrome/Edge extension (Manifest V3) that adds a **Country & Region** view to every public Codeforces contest standings page. Filter the standings by a single country **or by ICPC region** — for example **Africa & Arab (ACPC)** groups every Arab and African country together — and see the same rank colors, scoring, and submission popups you are used to on Codeforces.

No build step. No runtime dependencies. No backend or telemetry. Everything is plain JavaScript, bundled icons, and bundled flags.

---

## Features

### Classification and rankings

- **Country & Region tab** injected into every `/contest/<id>/standings` page.
- **Country | ICPC Region** toggle:
  - **Country** — one country at a time, ranked among its participants.
  - **ICPC Region** — all participants whose Codeforces profile country belongs to the selected region, across all **8 ICPC regions**, including **Africa & Arab (ACPC)**.
- **Country column in region view** so you can see which country each participant represents alongside their region rank and global rank.
- **Auto-detection**:
  - Country comes from your logged-in Codeforces profile (or a fixed default / last-viewed fallback).
  - Region view maps that country to its ICPC region (e.g. Egypt → Africa & Arab (ACPC), India → Asia West).
- **Your position banner** in both views: country/region rank, overall rank, solved/penalty or points, plus **Go to my row**.
- **Switch-back banner** when you are viewing a different country or region.
- **Optional All participants — rated, unrated and out-of-competition** — Codeforces' public API only returns *trusted* official standings, so the panel shows **Official-only by default** (fastest). In the background, right after the official standings render, the extension **automatically prefetches** Codeforces' **"show unofficial"** standings pages — no need to click first. Clicking **All participants** in the panel header then switches instantly (or shows the progress strip if loading is still in progress) to include **unrated contestants** and **out-of-competition participants** with their ranks, countries, ratings, problem results, flags, and first-solver highlights. The Official view stays fast and unchanged while prefetching (a small spinner on **All participants** shows it is getting ready). Virtual participants (`#`) and unranked practice rows are excluded. Clicking **Official** while viewing All participants cancels an in-progress load. If Codeforces blocks those extra pages, clicking **All participants** retries and shows a warning on failure. The popup also lets you choose Official-only or All participants as the default for new pages (All participants shows the progress strip and merges automatically), and `?participants=all` links open the all-participants view directly.

### Table and visualization

- **Country flags** — bundled 24×24 PNG flags for all **205** Codeforces countries and territories:
  - **Country view**: the selected country's flag replaces the globe tile in the panel header, and every row shows that flag next to the handle.
  - **ICPC Region view**: every row shows the participant's own country flag (for example Egyptian, Tunisian, and Palestinian flags in ACPC).
  - Flags are local extension assets; no external image requests are made.
- **ACPC branding** — when **Africa & Arab (ACPC)** is selected, the header shows the bundled ACPC logo. Other regions and Country view use the globe tile (or the selected country's flag).
- **Contest-time rank colors (Codeforces default)** — handle colors and rating pills use each participant's rating **at the time of the contest**, not their current rating. For finished contests this comes from `contest.ratingChanges` (`oldRating`), fetched once per contest and cached. Participants who were unrated at that contest appear gray with no rating pill. Running contests and unavailable rating data fall back to current ratings.
- **Both scoring systems** — ICPC-style (solved, penalty, `+` / `+k` / `-k` cells) and Codeforces-style (points, hacks, nominal max scores under problem letters).
- **First-solver highlight (dark-green cell)** — in the current classification, the participant with the earliest accepted submission time for each problem gets a dark-green problem cell, computed across the entire country or region (not just the visible page). A legend names the current classification, e.g. `First to solve in Egypt` or `First to solve in ACPC`.
- **First-solver handles under each problem column** — a slim second header row, labelled `First to solve in <classification>`, shows the handle of that problem's first solver directly below its column. Handles link to the profile (team names link to the team page), long names truncate with the full handle and solve time in the tooltip, and problems nobody in the classification solved show `—`.
- **Configurable page size** — **30 rows per page by default** for lighter, faster rendering. A **Rows per page** selector offers **30 / 50 / 100 / 200** and remembers your choice locally.

### Performance and caching

- **Progressive loading** — a small quick profile batch renders the top of the standings almost immediately; remaining profiles stream in with a progress strip and counts marked with `+`, then settle to exact totals without a page reload. While loading you can still switch countries/regions, search, and paginate. All-participant rows are prefetched automatically after the official standings render; when the **All participants** view is active, a second progress strip (`Loading all participants… X / Y pages`) shows the unrated & out-of-competition rows being merged in (clicking **Official** cancels it).
- **Instant local interactions** — switching country/region, changing rows per page, searching, and paginating make **zero extra API calls** once data is loaded.
- **Single-contest cache** — only the contest currently being viewed is stored. Opening another contest evicts the previous snapshot, while a shared profile cache (country, rating, rank) is reused across contests.
- **Resilient fetching** — retries with exponential backoff, automatic batch splitting when Codeforces rejects a handle, and de-duplication of simultaneous loads.

### Native Codeforces integration

- **Standard submission popups** on every table:
  - **Click a green score** (or **double-click / Ctrl+click** any problem cell) to open the native submission-history popup.
  - Click a **submission ID** in the popup to open the source-code viewer with syntax highlighting, Copy, and submission link.
  - **Double-click a contestant cell** to open that participant's full submission history for the contest.
- Works under Codeforces' Content Security Policy; reuses Codeforces' own facebox, templates, CSRF handling, and `/data/standings` + `/data/submitSource` endpoints.

### Sharing and personalization

- **Shareable URLs** that preserve classification, selection, and page:
  - Country: `?cs=country&country=Egypt&page=2`
  - Region: `?cs=country&view=region&region=ACPC&page=2`
- **Toolbar popup** — detects the active contest, jumps straight to the view, stores the default view (`Country` or `ICPC Region`), default country (auto-detect or fixed), and default participants (`Official only (fast)` or `All participants`), shows cache statistics, and clears cached data.

---

## Screenshots

| Country view — Egypt (ICPC scoring) | ICPC region view — Africa & Arab (ACPC) |
| --- | --- |
| ![Country standings for Egypt](docs/screenshots/country-view-egypt.png) | ![ACPC region standings](docs/screenshots/region-view-acpc.png) |

| Pagination and rows per page | Codeforces-style scoring — Vietnam |
| --- | --- |
| ![Pagination with the rows per page selector](docs/screenshots/rows-per-page.png) | ![Codeforces-style scoring for Vietnam](docs/screenshots/cf-scoring-vietnam.png) |

| Progressive loading preview | Native source-code popup |
| --- | --- |
| ![Loading remaining profiles with a preview table](docs/screenshots/progressive-loading.png) | ![Codeforces source-code popup opened from the table](docs/screenshots/source-code-popup.png) |

| Your row highlighted with the `YOU` tag | Toolbar popup |
| --- | --- |
| ![Your row highlighted with the YOU tag](docs/screenshots/your-position.png) | ![Extension popup with defaults and cache controls](docs/screenshots/popup.png) |

---

## Installation

### Requirements

- A Chromium-based browser with **Manifest V3** and **main-world content scripts**: **Chrome 111+**, **Edge 111+**, or a compatible Brave/Chromium build.
- No Node.js is required to use the extension.

### Option A — Install a release (recommended)

1. Download the latest `codeforces-country-region-standings-v1.7.0.zip` from the [Releases page](https://github.com/mohamed566666/codeforces-country-region-standings/releases/latest).
2. Extract the zip into a folder (the archive root contains `manifest.json`).
3. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
4. Click **Load unpacked** and select the extracted folder.
5. Pin **Codeforces Country & Region Standings** to the toolbar.

### Option B — Install from source

```bash
git clone https://github.com/mohamed566666/codeforces-country-region-standings.git
```

Then load the cloned folder with **Load unpacked** as described above. You can also run `npm run package` to build `dist/codeforces-country-region-standings-v1.7.0.zip` locally.

### Open it on Codeforces

1. Go to any public contest standings page, e.g. [codeforces.com/contest/2000/standings](https://codeforces.com/contest/2000/standings).
2. Click the **Country & Region** tab in the standings menu, or click the extension icon and press **Open Country & Region**.

<details>
<summary>Updating from an older version</summary>

- Reload the extension on `chrome://extensions`, then refresh the Codeforces tab.
- **From v1.7.x or earlier:** the cached contest is refetched once (contest cache version 5) so the snapshot keeps official rows and optional merged all-participant rows separately; cached profiles are reused.
- **From v1.6.x or earlier:** the snapshot also gains all-participant support and contest-time ratings when rebuilt; cached profiles are reused.
- **From v1.4.x or earlier:** rows also gain contest-time ratings and `participantId` when the snapshot is rebuilt; cached profiles are reused.
- **From v1.1.x or earlier:** any extra cached contests are also trimmed down to a single snapshot automatically.

</details>

---

## Usage

| Action | Where | Result |
| --- | --- | --- |
| Toggle **Country \| ICPC Region** | Panel header | Switches classification locally. Region view starts from the selected country's region when possible; toggling back keeps your country selection. |
| Toggle **Official \| All participants** | Panel header | **Official** (default) shows the fast official API standings. The extra show-unofficial pages are fetched automatically in the background right after the official standings load; **All participants** shows unrated and out-of-competition participants instantly once prefetched (or shows progress if still loading). |
| Choose a country or region | Dropdown | Instantly re-ranks the table and recomputes first-solver highlights. |
| **Search handle…** | Toolbar row | Filters the current country/region locally. Press `Esc` or use the clear button to reset. |
| **Rows per page** | Pager bar | Switch between 30 (default), 50, 100, and 200 rows. Resets to page 1, keeps your search, and is saved locally. |
| **Refresh** | Panel header | Bypasses the contest cache and reloads the latest standings. |
| **Go to my row** | Position banner | Jumps to the page containing your own row. |
| Click a green score / double-click or Ctrl+click a problem cell | Table | Opens the standard Codeforces submission-history popup. |
| Click a submission ID | History popup | Opens the source-code popup (requires a Codeforces login for other users' code). |
| Double-click a contestant cell | Table | Opens that participant's full submission history for the contest. |

### Defaults and selection order

- **Toggle classification** on the page with **Country | ICPC Region**.
- **Defaults in the popup**:
  - **View**: `Country` or `ICPC Region`.
  - **Country**: `Auto-detect (profile)` or a fixed country. In region view, a fixed country determines the default region.
  - **Participants**: `Official only (fast)` (default) or `All participants (unrated & out-of-competition)`.
- **Resolution order** when opening `?cs=country` without an explicit selection:
  - Country mode: URL `country=` → popup default country → logged-in Codeforces profile country → last country you viewed → prompt.
  - Region mode: URL `region=` → region of the popup default country → region of your logged-in profile country → last region you viewed → region of your last country → prompt.
  - Explicit share-link parameters (`country=`, `region=`, `view=`) always win over defaults. `participants=all` opens the all-participants view directly; without it the popup default participants setting applies.
- Changing the classification or selection on the page remembers `defaultView`, `lastCountry`, and `lastRegion` in `chrome.storage.local`, so the next visit starts the same way. The popup shows and can change these defaults.
- `pageSize` is a local preference and is intentionally **not** part of shared URLs: a `?page=2` link uses the recipient's selected rows-per-page setting, and changing rows per page resets to page 1.
- In region view, a note below the controls explains the selected region and its membership.

### First-solver highlight

- A **dark-green problem cell** marks the first participant in the current classification to solve that problem.
- “First” means the **smallest accepted submission time** (`bestSubmissionTimeSeconds`) among all participants of the selected country or region — not necessarily the top-ranked solver. For example, if a lower-ranked Egyptian participant solved problem A in `00:02` while the country #1 solved it in `00:06`, the lower-ranked participant gets the dark-green A cell.
- Only accepted cells (`points > 0` with a valid submission time) can be highlighted. One solver is chosen per problem per classification; if two participants share the exact same best time, the higher-ranked one gets the highlight.
- Switching country/region recomputes the highlight for the new classification. In region view, all countries of the region compete together.
- The highlight is computed over the whole classification, so it stays the same while you search or page through results. During progressive loading it is hidden until final data arrives, then appears with the legend above the table.
- The **handle of the first solver** for every problem is also shown in a dedicated row under the problem letters in the table header:
  - Under **A**, **B**, **C**, … you see the handle that solved that problem first in the selected country or region (for example `AhmedElseyoufi` under A for Egypt in Round 966).
  - Clicking a handle opens that participant's Codeforces profile; for team rows the team name links to the team page.
  - Long handles are shortened with an ellipsis to fit the column; hover for `First to solve in <classification>: <handle> · HH:MM`.
  - Problems nobody in the classification solved show a muted `—`.
  - The row is hidden during progressive loading (so provisional data never shows a wrong first solver) and appears once final data arrives. It updates automatically when you switch country/region, while staying fixed during search and pagination.
- Hovering a highlighted cell shows `First to solve in <classification> · …` in its tooltip.

### Submission details (standard Codeforces behavior)

| Action | Result |
| --- | --- |
| Click a **green** score/status cell | Opens the submission-history popup for that problem. |
| **Double-click** or **Ctrl+click** any problem cell | Opens the submission-history popup (even for rejected or empty cells). |
| Click a **submission ID** in the popup | Opens the source-code popup (same viewer as standard Codeforces). |
| **Double-click** a contestant (Who) cell — not the handle link | Opens that participant's full submission history for the contest. |
| Single click a non-green problem cell | Does nothing, matching standard standings. |

The popup reuses Codeforces' own facebox, templates, CSRF handling, and (when available) the native `showSubmissionSourceCode` viewer; if the native viewer is not present, the extension renders the same `.source-popup` template itself. Codeforces may require you to be logged in to reveal other users' source code; when logged out, the extension shows a clear login hint instead of failing silently. Submission history itself is loaded from the same `/data/standings` endpoint that standard standings use.

---

## ICPC regions

The region view uses the eight ICPC regions (2025–26 structure). Countries are assigned from the participant's Codeforces profile country; see [`src/data/regions.js`](src/data/regions.js) for the exact list.

| Region (dropdown label) | URL id | Countries | Count |
| --- | --- | --- | ---: |
| Africa & Arab (ACPC) | `ACPC` | All African countries and all Arab countries (including Arab countries in Asia). | 49 |
| Asia East | `ASIA_EAST` | China, Hong Kong, Macao, Mongolia, North Korea. | 5 |
| Asia Pacific | `ASIA_PACIFIC` | East Asia, Southeast Asia, and Oceania (Japan, South Korea, Taiwan, Vietnam, Thailand, Indonesia, Australia, New Zealand, Pacific islands, …). | 34 |
| Asia West | `ASIA_WEST` | India, Bangladesh, Pakistan, Afghanistan, Bhutan, Iran, Nepal, Sri Lanka. | 8 |
| Europe | `EUROPE` | ICPC Europe (CERC, NWERC, SEERC, SWERC), including Turkey, Cyprus, Ukraine, and Moldova. | 51 |
| Latin America | `LATIN_AMERICA` | Mexico, Central America, the Caribbean, and South America. | 38 |
| North America | `NORTH_AMERICA` | United States, Canada, and nearby North Atlantic territories (Bermuda, Greenland, Saint Pierre and Miquelon). | 5 |
| Northern Eurasia | `NORTHERN_EURASIA` | Armenia, Azerbaijan, Belarus, Georgia, Kazakhstan, Kyrgyzstan, Russia, Tajikistan, Turkmenistan, Uzbekistan. | 10 |

Notes:

- **ACPC = Africa & Arab**: every African country and every Arab country (including Arab countries in Asia) is in this region. Non-Arab West/Central Asian countries are in Asia West or Northern Eurasia; Turkey and Cyprus are in Europe per ICPC region boundaries.
- Five uninhabited Codeforces territories belong to no ICPC region and are left unmapped: Antarctica, British Indian Ocean Territory, Heard Island and McDonald Islands, South Georgia and the South Sandwich Islands, and United States Minor Outlying Islands.
- Region values in share links are forgiving: `?region=ACPC`, `?region=acpc`, `?region=africa-arab`, `?region=Africa%20%26%20Arab`, and `?region=latin-america` all resolve to the canonical region id.

---

## How it works (and why it is fast)

- On a normal standings page, the content script only injects the menu tab. **No API requests or caching happen until you open the Country & Region view.**
- Opening the view:
  1. **One** `GET /api/contest.standings?contestId=<id>` returns the complete official standings.
  2. For finished contests, **one** `GET /api/contest.ratingChanges?contestId=<id>` runs in parallel with profile batches. Its `oldRating` values provide contest-time rating pills and rank colors; running or unrated events fall back to current ratings.
  3. Handles whose profiles are not cached are fetched with batched form `POST /api/user.info` requests. The first request is a deliberately small **quick batch** (top rows of the standings + your logged-in handle, up to 1,200 handles / 14,000 characters); the rest go in large batches of up to 10,000 handles / 65,000 characters, **4 in parallel**. A huge ~17,500-participant round needs only **4 profile requests total** (1 quick + 3 large).
  4. As soon as the quick batch and rating changes resolve, the worker sends an early preview and the table renders immediately — marked `48+ participants` with a **“Loading remaining Codeforces profiles… N%”** strip. The remaining batches keep running in parallel; when they finish, the table, rankings, and counts update automatically to exact values with no page reload. A shared `?page=2` link keeps its requested page and shows it once the final data arrives.
  5. A finished contest snapshot is saved only after all batches complete. Revisits then open from cache almost instantly.
  6. **All participants (unrated + out-of-competition) prefetched automatically:** right after the official snapshot renders, if the cached snapshot has no merged rows yet, the content script reads Codeforces' `?showUnofficial=true` standings pages (200 rows per page) and skips virtual participants (`#`) and unranked practice rows — without waiting for a click. Only ranked pages are fetched; the last ranked page is found with a quick binary search. The Official view stays visible and unchanged while this runs; the **All participants** button shows a small spinner. When you open **All participants** (or have it as the popup/URL default), a **“Loading all participants… X / Y pages”** strip is shown while it finishes, and clicking **Official** cancels it. The parsed rows are merged into the cached snapshot separately from the official baseline: official rows keep their API data (exact submission seconds, hacks), new rows get their country and rating (contest-time rating for contestants, current rating for out-of-competition participants, gray/unrated for unrated contestants), and global ranks are re-numbered preserving Codeforces tie groups. The table, first-solver handles, and highlights update in place, and switching back to Official is instant. The merged snapshot is cached so revisits and toggling between views are instant. If Codeforces challenges the paginated unofficial URLs, a hidden same-origin iframe completes the browser check once; if that still fails while Official is shown the failure stays silent and clicking **All participants** retries. If loading was requested and fails, official standings remain with a warning and clicking **All participants** retries.
- **Region classification, flags, first-solver handles and highlights, and page size are completely local**: once profiles are loaded, each row's country is mapped to its ICPC region in the content script, flags are bundled extension images, and the earliest accepted time per problem (plus the handle shown under each problem column) is computed over the selected country/region rows. Switching between a country and a region, between regions, searching, paginating, and changing rows per page make **zero extra API calls**.
- **Submission popups stay native**: the normalized contest cache stores each row's `participantId`, and problem cells carry their problem index (`A`, `B`, …). Opening a problem popup fetches the participant's contest history from `/data/standings` and keeps the events whose problem link matches the clicked column, so lookups never depend on internal `problemId` attributes from Codeforces' hidden standings table (which can shift on some table layouts). `src/history-bridge.js` runs in the page's main world to drive Codeforces' own popup and `/data/standings` + `/data/submitSource` requests; it works under Codeforces' Content Security Policy without inline script injection.
- **Renamed handles are handled correctly**: `user.info` returns one entry per requested handle in order, but renamed users are returned under their new handle. The worker zips results back to the requested handles, so old contest rows still get their country/rating.
- **Caching** (IndexedDB `cfcs-db`, local to the extension):
  - **one contest snapshot at a time** — opening contest B deletes contest A's cached snapshot before loading B; legacy multi-contest caches are cleaned automatically on startup/popup open;
  - finished contests: 7 days;
  - running contests: 60 seconds;
  - contests with unresolved profiles: 5 minutes;
  - profile records (country, rating, rank): shared across contests, refreshed after 30 days;
  - snapshots store official rows and merged all-participant rows separately; all-participant pages are prefetched automatically once per contest and cached, so switching **Official / All participants** and revisiting a contest make zero unofficial page requests;
  - failed all-participants loads keep the official view without an automatic retry timer; click **All participants** to retry immediately (background prefetch failures stay silent while Official is shown);
  - returning to a replaced contest re-fetches its standings and (for finished contests) rating changes; all known profiles are reused;
  - reopening a running contest or pressing refresh re-fetches standings (+ rating changes when finished); all known profiles are reused, and refresh waits for final data instead of flickering a preview.
- **Resilience**: rate limits, 5xx, and network errors are retried with exponential backoff. If Codeforces rejects a batch (for example, because of one bad handle), it is split in half to isolate the problem. Simultaneous loads of the same contest are de-duplicated.
- **Security**: the main-world bridge only accepts messages from the page's own `window` with the `__cfcsStandings` marker and numeric IDs; API text is inserted with `textContent` / DOM helpers; `innerHTML` is used only for the extension's static icon SVG table. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full data flow and message protocol.

### Permissions and privacy

| Permission / resource | Why it is needed |
| --- | --- |
| `storage` | Popup default view/country/participants, last-viewed country/region, and rows-per-page preference. |
| `https://codeforces.com/*` | Run the content script on contest standings pages and fetch the public Codeforces API from the service worker. |
| `web_accessible_resources` (`assets/icons/ACPC.png`, `assets/flags/*.png` for `https://codeforces.com/*`) | Lets the standings panel display the bundled ACPC logo and 205 local country flags. |

Cached standings and profiles live in your browser's IndexedDB. There is **no telemetry, tracking, analytics, or third-party server**.

### Notes and limitations

- **All ranked participants — prefetched automatically, Official shown first; virtual and practice rows excluded.** The public `contest.standings` API returns only trusted official rows; unrated and out-of-competition participants are read from the paginated "show unofficial" standings pages, which are prefetched in the background after the official standings load. Virtual participants (`#`) and unranked practice submissions are intentionally excluded. If Codeforces blocks those extra pages (security check or rate limit), the Official view is unaffected; choosing **All participants** retries and shows a warning if it still fails.
- **Minute-resolution times for unofficial rows.** Codeforces' unofficial standings HTML shows submission times as `HH:MM`. For participants taken from those pages, times are treated as the end of that minute (so an official participant with an exact time always wins same-minute first-solver ties). Official rows keep exact API seconds.
- **Gym, mashup, and private contests are not supported** because `contest.standings` requires authentication for them. Regular public contests (Div. 1–4, Educational, etc.) work.
- Participants who have not set a country on their Codeforces profile cannot be listed; counts only include users with a country. Country membership comes solely from the participant's Codeforces profile.
- In team contests, a team is included in a region if any member's profile country is in that region; the Country column lists members' countries.
- The UI is in English. It targets Chromium browsers (Chrome, Edge, Brave, etc.) with Manifest V3 and Chrome 111+.
- First load times depend on Codeforces API latency. During live contests, the public standings may lag or be unavailable depending on Codeforces' settings; the page shows the API's status message and a retry button.
- **Viewing source code may require a Codeforces login.** That restriction comes from Codeforces (`/data/submitSource` returns 403 to anonymous visitors); the submission-history popup itself works logged out.
- For finished contests, rating colors rely on `contest.ratingChanges`; if that request fails or returns an empty list (e.g. unrated rounds, or a contest right before ratings are published), the extension falls back to current ratings. Participants missing from a non-empty rating-changes list are treated as unrated at contest time (gray, no rating pill), matching standard standings.
- During progressive loading, counts and your position are provisional until the loading strip disappears and the `+` disappears from the counts. Your country/region selection, search text, rows-per-page setting, and current page are preserved when final data replaces the preview.

---

## Project structure

```text
codeforces-country-region-standings/
├── manifest.json                 Manifest V3 definition
├── src/
│   ├── background.js             Service worker: API fetching, batching, caching, progress
│   ├── content.js                Page UI: tab, panel, tables, banner, search, pager, interactions
│   ├── content.css               Styles for the injected UI
│   ├── history-bridge.js         Main-world bridge: standard Codeforces history + source popups
│   ├── lib.js                    Shared helpers (chunking, formatting, pagination, rating tiers, first solvers)
│   ├── unofficial.js             Unofficial participants collector: fetches & parses "show unofficial" standings pages
│   ├── data/
│   │   ├── countries.js          Codeforces country names + flag codes
│   │   └── regions.js            ICPC regions, country mapping, region alias helpers
│   └── popup/
│       └── popup.html|css|js     Toolbar popup (current tab, defaults, cache)
├── assets/
│   ├── icons/                    Extension icons (16, 32, 48, 128) + ACPC.png
│   └── flags/                    Bundled 24×24 PNG flags for all 205 countries/territories
├── tests/
│   ├── lib.test.mjs              Unit tests for shared helpers
│   ├── regions.test.mjs          Unit tests for ICPC region mapping and aliases
│   └── flags.test.mjs            Unit tests for flag coverage and image validity
├── scripts/
│   ├── validate.mjs              Manifest, dataset, flag and repository validation
│   └── package.mjs               Zero-dependency deterministic ZIP builder
├── docs/
│   ├── ARCHITECTURE.md           Components, data flow, messaging, caching, security
│   └── screenshots/              Images used in this README
├── .github/                      CI/release workflows, issue forms, PR template, dependabot
├── CHANGELOG.md                  Release history (Keep a Changelog)
├── CONTRIBUTING.md               Git flow, commit conventions, PR and testing guide
├── SECURITY.md                   Vulnerability reporting and privacy notes
├── CODE_OF_CONDUCT.md            Contributor Covenant 2.1
├── LICENSE                       MIT
└── package.json                  Node scripts for checks and packaging (no dependencies)
```

`dist/` is generated by `npm run package` and is not committed. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for a deep dive into the runtime components and data flow.

---

## Development

Only [Node.js](https://nodejs.org/) 20+ is needed — there are no dependencies to install.

```bash
npm run check      # validate manifest/datasets/flags + run unit tests
npm test           # unit tests only (node --test)
npm run validate   # manifest references, datasets, flags, required repository files
npm run package    # builds dist/codeforces-country-region-standings-v<version>.zip
```

- **Unit tests** cover rating tiers, rank titles, handle chunking, pagination helpers, first-solver selection, region mapping/aliases, and flag asset coverage/validity.
- **After editing extension files**, press the reload icon for the extension on `chrome://extensions`, then reload the Codeforces tab.
- Manual testing checklist: see [`CONTRIBUTING.md`](CONTRIBUTING.md#manual-testing-checklist).

### Continuous integration and releases

- **CI** (`.github/workflows/ci.yml`) runs on pushes to `main`/`develop` and on pull requests: validation, unit tests, packaging, and archive verification on Node 20, 22, and 24, uploading the built zip as an artifact.
- **Release** (`.github/workflows/release.yml`) runs when a `v*.*.*` tag is pushed: it verifies the tag matches `manifest.json`, re-runs checks, packages the extension, and publishes a GitHub Release with generated notes and the zip attached.
- **Release checklist**:
  1. Bump the version in `manifest.json`, `package.json`, and `package-lock.json`; update `CHANGELOG.md`.
  2. Merge the release branch into `main` and tag it `vX.Y.Z`; back-merge `main` into `develop`.
  3. Push `main`, `develop`, and the tag; GitHub Actions publishes the release.

### Branching model (Git flow)

- `main` — released, production-ready code; every commit is a tagged release.
- `develop` — integration branch for the next release.
- `feature/<name>` and `fix/<name>` — branched from `develop` and merged back with `--no-ff`.
- `release/vX.Y.Z` — branched from `develop`, merged into `main` (tagged) and back into `develop`.
- `hotfix/vX.Y.Z` — branched from `main`, merged into `main` (tagged) and into `develop`.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/). More details in [`CONTRIBUTING.md`](CONTRIBUTING.md).

---

## Contributing

Contributions are welcome! Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) before opening a pull request.

- **Bug reports / feature ideas**: use the [issue templates](https://github.com/mohamed566666/codeforces-country-region-standings/issues/new/choose).
- **Security issues**: report privately following [`SECURITY.md`](SECURITY.md) instead of opening a public issue.
- **Pull requests**: target `develop`, keep changes focused, include screenshots for UI changes, and confirm `npm run check` and `npm run package` pass.

---

## Acknowledgements

- [Codeforces](https://codeforces.com) for the platform and public API. This project is an independent community extension and is not affiliated with or endorsed by Codeforces.
- Codeforces' 24×24 flag icons cover most of the bundled flags; [flagcdn](https://flagcdn.com) supplied the modern flags missing from that set (CW, XK, SX, SS); the historical Serbia and Montenegro flag is generated locally.
- ICPC region boundaries follow the 2025–26 ICPC region structure.

## License

Licensed under the [MIT License](LICENSE) © 2026 Mohamed Gamal.
