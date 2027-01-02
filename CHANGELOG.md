# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.7.0] - 2027-01-02

### Added

- **All participants in Country and ICPC Region standings**: unrated contestants and
  out-of-competition participants appear alongside trusted official participants. The
  extension reads Codeforces' paginated **"show unofficial"** standings pages (200 rows per
  page), fetches only the ranked pages (finding the last ranked page with a quick binary
  search), and merges them with the official API rows. New rows get their country, flag,
  problem results, hacks, first-solver participation, and rating (contest-time `oldRating`
  for contestants — gray/unrated when unrated that round — and current rating for
  out-of-competition rows). Virtual participants (`#`) and unranked practice rows are
  excluded; global ranks are re-numbered while preserving Codeforces tie groups.
- **Fast Official view with automatic background prefetch**: the panel opens on the fast
  **Official** standings from the Codeforces API while the extra show-unofficial pages are
  prefetched automatically in the background — no click needed. The panel header has an
  **Official | All participants** switch: the All participants button shows a small
  spinner while prefetching and switches instantly once ready (or shows a
  `Loading all participants… X / Y pages` progress strip if still loading). Clicking
  **Official** while viewing All participants cancels an in-progress load. If a background
  prefetch fails while Official is shown it stays silent; a failed requested load falls
  back to Official with a footer warning — clicking **All participants** retries.
- **Default participants preference in the popup**: choose whether new pages open with
  **Official only (fast)** (default) or **All participants** automatically (shows the
  progress strip and merges without clicking). Stored as `defaultParticipants` in
  `chrome.storage.local`.
- **Shareable `participants=all` URL parameter** so an all-participants view can be
  linked or reloaded directly.
- **Cloudflare clearance fallback**: when Codeforces challenges the paginated unofficial
  URLs, a hidden same-origin iframe completes the browser check once and the collector
  continues; if clearance still fails, the Official view remains usable.

### Changed

- **Contest cache version bumped to 5**: snapshots keep the official API rows (`rows`) and
  the merged all-participant rows (`unofficialRows`) separately, so toggling between
  Official and All participants and revisiting a contest make no unofficial page requests,
  while the official baseline keeps its original ranks. Cached snapshots from older
  versions are refetched once (profiles are reused).
- README, architecture documentation, and screenshots updated for the all-participants
  view, the Official/All switch, the prefetch status, and the popup preference.

## [1.6.2] - 2027-01-01

### Fixed

- **Submission history lookups no longer depend on internal `problemId` attributes**
  from the hidden native standings table. The bridge now fetches the participant's contest
  history and filters per-problem popups by each event's problem link (`A`, `B`, …),
  fixing "No submissions for this problem." being shown for solved problems when the live
  table layout made harvested ids point at the wrong problem. Every problem cell remains
  clickable regardless of the native table.

## [1.6.1] - 2027-01-01

### Fixed

- **Submission history popups now render like native Codeforces**: the `ROOM` event that
  starts every `/data/standings` response is skipped in per-problem history (no more stray
  `00:00:00` line), contestant history shows the room assignment, all event types
  (`SUBMIT`, `PROBLEM_LOCK`, `CHALLENGE_BY_PARTY`, `CHALLENGE_FOR_PARTY`) render
  correctly, and histories with no matching submissions show a clear
  "No submissions for this problem." message.
- **Problem column ids are validated against the native standings header** before being
  used for submission lookups, preventing history requests from targeting the wrong
  problem if the native table has an unexpected column layout.

## [1.6.0] - 2027-01-01

### Added

- **First-solver handles under problem columns**: a second header row in the standings
  table shows the handle (or team name) of the first participant to solve each problem in
  the selected country or ICPC region, directly below the problem letter. Handles link to
  the profile/team page, long labels truncate with the full handle and solve time in the
  tooltip, and unsolved problems show `—`. The row stays hidden during progressive loading
  and appears when final data arrives.

### Changed

- **README screenshots refreshed** to show the first-solver handles row.

## [1.5.0] - 2027-01-01

### Added

- **Country flags**: every participant row now shows a 24×24 flag next to the handle in
  both Country and ICPC Region views. In Country view the selected country's flag also
  replaces the globe tile in the panel header.
- **Bundled flag assets**: all 205 Codeforces countries and territories have local PNG
  flags in `assets/flags/<code>.png` with a country-to-code map in
  `src/data/countries.js`. No external image requests are made.
- **Contest-time rank colors** (Codeforces default): handle colors and rating pills now
  use each participant's rating at the time of the contest (`oldRating` from
  `contest.ratingChanges`) instead of their current rating. Unrated-at-contest
  participants appear gray with no rating pill. Running contests and missing rating
  data fall back to current ratings.
- **Rows per page selector**: the pager lets you choose 30, 50, 100 or 200 rows. The
  default is now **30 rows per page** for faster rendering and progressive previews.
  The preference is saved in `chrome.storage.local`.
- **Repository tooling**: `scripts/validate.mjs` (manifest, dataset and asset checks),
  `scripts/package.mjs` (zero-dependency deterministic ZIP builder), `npm` scripts,
  and Node unit tests for flag coverage.
- **Documentation and community files**: rewritten README with screenshots,
  `docs/ARCHITECTURE.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`,
  issue forms, pull-request template, and CI/release GitHub Actions workflows.

### Changed

- **Repository layout**: extension source moved under `src/` (`src/background.js`,
  `src/content.js`, `src/content.css`, `src/history-bridge.js`, `src/lib.js`,
  `src/data/`, `src/popup/`), icons and flags under `assets/`, tests under `tests/`,
  and tooling under `scripts/`.
- **Manifest paths** updated for the new layout; `web_accessible_resources` now exposes
  `assets/icons/ACPC.png` and `assets/flags/*.png`.
- **Contest cache version bumped to 3** so cached snapshots store contest-time ratings.
  The currently cached contest is refetched once; cached profiles are reused.
- **Pagination, search, "Go to my row" and shared `?page=` links** now respect the
  selected page size.
- **Country dataset**: the bundled country and flag lists contain 205 countries and
  territories (ICPC Europe: 51); validation, unit tests and documentation are aligned
  with it.

### Fixed

- Flag images are loaded from extension-local URLs on every Codeforces standings page.
- Region membership dataset is consistent with the bundled 205-country list (with the
  five uninhabited territories intentionally left unmapped).

### Earlier releases

Internal releases `1.0.0`–`1.4.0` introduced country and ICPC region classification,
progressive loading, the single-contest cache, first-solver highlights, ACPC branding,
both ICPC-style and Codeforces-style scoring, and native Codeforces submission
history/source popups. Version `1.5.0` is the first publicly versioned release.

[Unreleased]: https://github.com/mohamed566666/codeforces-country-region-standings/compare/v1.7.0...HEAD
[1.7.0]: https://github.com/mohamed566666/codeforces-country-region-standings/releases/tag/v1.7.0
[1.6.2]: https://github.com/mohamed566666/codeforces-country-region-standings/releases/tag/v1.6.2
[1.6.1]: https://github.com/mohamed566666/codeforces-country-region-standings/releases/tag/v1.6.1
[1.6.0]: https://github.com/mohamed566666/codeforces-country-region-standings/releases/tag/v1.6.0
[1.5.0]: https://github.com/mohamed566666/codeforces-country-region-standings/releases/tag/v1.5.0
