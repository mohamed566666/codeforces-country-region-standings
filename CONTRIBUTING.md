# Contributing

Thanks for your interest in improving **Codeforces Country & Region Standings**.
Bug reports, feature ideas, documentation fixes, and pull requests are welcome.

## Getting started

1. Fork the repository and clone your fork.
2. Install [Node.js](https://nodejs.org/) 20 or newer (only needed for checks and packaging —
   the extension itself has no build step and no runtime dependencies).
3. Load the unpacked extension in Chrome/Edge:
   - Open `chrome://extensions` and enable **Developer mode**.
   - Click **Load unpacked** and select the repository root (the folder containing
     `manifest.json`).
4. Open a standings page such as `https://codeforces.com/contest/2000/standings` and open
   the **Country & Region** tab.

## Branching model (Git flow)

| Branch | Purpose |
| --- | --- |
| `main` | Released, production-ready code. Every commit on `main` is a release tagged `vX.Y.Z`. |
| `develop` | Integration branch for the next release. |
| `feature/<short-name>` | New features, branched from `develop` and merged back with `--no-ff`. |
| `fix/<short-name>` | Non-urgent bug fixes, branched from `develop`. |
| `release/vX.Y.Z` | Release preparation from `develop`; merged into `main` (tagged) and back into `develop`. |
| `hotfix/vX.Y.Z` | Urgent fixes branched from `main`; merged into `main` (tagged) and `develop`. |

Example:

```bash
git switch develop
git switch -c feature/my-feature
# ... commit your work ...
git switch develop
git merge --no-ff feature/my-feature
git branch -d feature/my-feature
```

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

```text
feat: add region filter to the popup
fix: keep current page when rows per page changes
docs: document cache versioning
chore: bump actions/checkout to v4
```

Common types: `feat`, `fix`, `docs`, `test`, `refactor`, `style`, `chore`, `ci`.

## Pull requests

- Target `develop` (or `main` for a hotfix).
- Keep each pull request focused on one change.
- Fill in the pull-request template, including how you tested the change.
- Add screenshots or a short screen recording for UI changes.
- Make sure `npm run check` and `npm run package` pass locally.

## Local checks

```bash
npm run check      # manifest/data validation + unit tests
npm test           # unit tests only (node --test)
npm run validate   # manifest, datasets, flags and repository metadata
npm run package    # builds dist/codeforces-country-region-standings-v<version>.zip
```

## Manual testing checklist

Because the extension runs inside real Codeforces pages, please verify the affected areas
manually before opening a pull request:

- Normal standings page only injects the **Country & Region** tab (no API calls).
- Opening the tab loads country standings and shows flags and contest-time rank colors.
- Switching to **ICPC Region** (e.g. **Africa & Arab (ACPC)**) shows the ACPC logo and
  per-row flags; switching to another region restores the globe.
- **Rows per page** selector changes the page size and persists after reload.
- Search, pagination, and shared URLs (`?cs=country&country=Egypt&page=2`,
  `?cs=country&view=region&region=ACPC`) work as expected.
- First-solver dark-green cells appear for the selected country/region.
- Clicking a green score (or double-clicking a problem cell) opens the standard submission
  history popup; clicking a submission ID opens the source-code popup.
- The popup shows defaults, cache stats, and clears the cache.

## Code style

- Vanilla JavaScript (ES2022), loaded as classic scripts — there is no bundler or
  transpiler. Keep `src/lib.js` importable from Node for unit tests.
- Follow the existing style (2-space indentation, double quotes, semicolons).
- The content script must stay compatible with Codeforces' Content Security Policy:
  no inline `<script>` injection, no `eval`, no `new Function`.
- Do not add external network requests, analytics, or third-party scripts.
- New country data must stay consistent across `src/data/countries.js`,
  `src/data/regions.js`, and `assets/flags/`; `npm run validate` enforces this.
- Update `README.md` and `CHANGELOG.md` when behavior or user-visible features change.

## Reporting bugs and requesting features

Use the issue templates in [Issues](https://github.com/mohamed566666/codeforces-country-region-standings/issues).
For security issues, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
