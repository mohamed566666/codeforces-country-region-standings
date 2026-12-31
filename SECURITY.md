# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.5.x | ✅ |
| < 1.5.0 | ❌ |

## Reporting a vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, report them privately using GitHub's
[private vulnerability reporting](https://github.com/mohamed566666/codeforces-country-region-standings/security/advisories/new)
for this repository. Include:

- a description of the issue and its potential impact,
- steps to reproduce or a proof of concept,
- the extension version and browser version you tested.

You can expect an acknowledgement within a few days. Confirmed issues will be fixed on a
`hotfix/vX.Y.Z` branch and released as a patch version.

## Scope

This extension is a static Manifest V3 extension. Areas of particular interest:

- Permission scope in `manifest.json` (`storage`, `https://codeforces.com/*`, and
  `web_accessible_resources`).
- The main-world bridge (`src/history-bridge.js`) and its `window.postMessage` protocol
  used to open Codeforces' native submission popups.
- Handling of data returned by the Codeforces API and Codeforces HTML pages.
- Any possibility of leaking cached data outside the browser extension's own IndexedDB.

## Privacy

The extension has no backend, telemetry, or third-party requests. It talks only to
`https://codeforces.com` (public API and the pages you visit), stores caches in the
extension's local IndexedDB and preferences in `chrome.storage.local`, and bundles all
icons and flags locally. Please do not include API keys, tokens, or personal data in bug
reports.
