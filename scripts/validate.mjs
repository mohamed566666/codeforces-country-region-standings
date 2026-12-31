#!/usr/bin/env node
/**
 * Repository validation (no external dependencies).
 *
 * Checks that the manifest references existing files, that the country/flag/region
 * datasets are internally consistent, and that every bundled flag is valid.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const fail = (message) => errors.push(message);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(root, rel));

function expandPattern(pattern) {
  if (!pattern.includes("*")) return exists(pattern) ? [pattern] : [];
  const dir = path.posix.dirname(pattern);
  const suffix = path.posix.basename(pattern).replace(/^\*/, "");
  const base = path.join(root, dir);
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base)
    .filter((name) => name.endsWith(suffix))
    .map((name) => path.posix.join(dir, name));
}

// ---------------------------------------------------------------------------
// manifest.json
// ---------------------------------------------------------------------------
let manifest;
try {
  manifest = JSON.parse(read("manifest.json"));
} catch (error) {
  fail(`manifest.json is not valid JSON: ${error.message}`);
}

let packageJson = {};
try {
  packageJson = JSON.parse(read("package.json"));
} catch (error) {
  fail(`package.json is not valid JSON: ${error.message}`);
}

if (manifest) {
  if (manifest.manifest_version !== 3) fail("manifest_version must be 3");
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version || "")) fail("manifest version must be semver x.y.z");
  if (packageJson.version && packageJson.version !== manifest.version) {
    fail(`package.json version (${packageJson.version}) !== manifest version (${manifest.version})`);
  }

  const referenced = new Set();
  if (manifest.background?.service_worker) referenced.add(manifest.background.service_worker);
  if (manifest.action?.default_popup) referenced.add(manifest.action.default_popup);
  for (const icon of Object.values(manifest.icons || {})) referenced.add(icon);
  for (const icon of Object.values(manifest.action?.default_icon || {})) referenced.add(icon);
  for (const script of manifest.content_scripts || []) {
    for (const file of [...(script.js || []), ...(script.css || [])]) referenced.add(file);
  }
  for (const resource of manifest.web_accessible_resources || []) {
    for (const pattern of resource.resources || []) {
      const matches = expandPattern(pattern);
      if (matches.length === 0) fail(`web_accessible_resources pattern matched no files: ${pattern}`);
      matches.forEach((file) => referenced.add(file));
    }
  }
  for (const file of referenced) {
    if (!exists(file)) fail(`manifest references missing file: ${file}`);
  }
  if (!(manifest.permissions || []).includes("storage")) fail("expected the storage permission");
  if (!(manifest.host_permissions || []).includes("https://codeforces.com/*")) {
    fail("expected host permission for https://codeforces.com/*");
  }
  console.log(
    `manifest.json: v${manifest.version}, ${referenced.size} referenced files, ${(manifest.content_scripts || []).length} content script bundles`
  );
}

// ---------------------------------------------------------------------------
// Country, flag and region datasets
// ---------------------------------------------------------------------------
const dataSandbox = { self: {} };
try {
  vm.runInNewContext(
    read("src/data/countries.js") + "\n" + read("src/data/regions.js"),
    dataSandbox
  );
} catch (error) {
  fail(`dataset scripts failed to evaluate: ${error.message}`);
}

const countries = Array.from(dataSandbox.self.CFCS_COUNTRIES || []);
const codes = dataSandbox.self.CFCS_COUNTRY_CODES || {};
const regionLib = dataSandbox.self.CFCSRegionLib;
const regions = Array.from(dataSandbox.self.CFCS_ICPC_REGIONS || []);

if (countries.length !== 205) fail(`expected 205 countries, found ${countries.length}`);
if (new Set(countries).size !== countries.length) fail("duplicate country names");
if (!regionLib) fail("CFCSRegionLib missing after loading data scripts");

const mapped = new Set();
for (const region of regions) {
  for (const country of region.countries) {
    if (mapped.has(country)) fail(`country mapped to multiple regions: ${country}`);
    mapped.add(country);
  }
}

const fullyUnmapped = [];
let totalFlagBytes = 0;
for (const country of countries) {
  const code = codes[country];
  if (!/^[a-z]{2}$/.test(code || "")) {
    fail(`invalid or missing flag code for ${country}`);
    continue;
  }
  const flagPath = path.join("assets", "flags", `${code}.png`);
  if (!exists(flagPath)) {
    fail(`missing flag image for ${country}: ${flagPath}`);
    continue;
  }
  const buffer = fs.readFileSync(path.join(root, flagPath));
  totalFlagBytes += buffer.length;
  if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    fail(`flag is not a PNG: ${flagPath}`);
  } else if (buffer.readUInt32BE(16) !== 24 || buffer.readUInt32BE(20) !== 24) {
    fail(`flag must be 24x24: ${flagPath}`);
  }
  const regionId = regionLib ? regionLib.regionForCountry(country) : "";
  if (!regionId) fullyUnmapped.push(country);
  else if (!regions.some((r) => r.id === regionId)) fail(`unknown region id ${regionId} for ${country}`);
}

const allowedUnmapped = [
  "Antarctica",
  "British Indian Ocean Territory",
  "Heard Island and McDonald Islands",
  "South Georgia and the South Sandwich Islands",
  "United States Minor Outlying Islands"
];
if (JSON.stringify(fullyUnmapped.sort()) !== JSON.stringify(allowedUnmapped)) {
  fail(`unexpected unmapped countries: ${fullyUnmapped.join(", ")}`);
}

console.log(
  `datasets: ${countries.length} countries, ${regions.length} ICPC regions, ${countries.length - fullyUnmapped.length} mapped, ${
    countries.length
  } flags (${(totalFlagBytes / 1024).toFixed(0)} KiB)`
);

// ---------------------------------------------------------------------------
// Repository metadata files
// ---------------------------------------------------------------------------
for (const required of [
  "README.md",
  "LICENSE",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "CODE_OF_CONDUCT.md",
  ".github/workflows/ci.yml",
  ".github/workflows/release.yml",
  ".github/PULL_REQUEST_TEMPLATE.md"
]) {
  if (!exists(required)) fail(`missing repository file: ${required}`);
}

if (errors.length) {
  console.error(`\nValidation failed with ${errors.length} error(s):`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log("Validation passed.");
