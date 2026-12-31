import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sandbox = { self: {} };
vm.runInNewContext(
  fs.readFileSync(path.join(root, "src", "data", "countries.js"), "utf8") +
    "\n" +
    fs.readFileSync(path.join(root, "src", "data", "regions.js"), "utf8"),
  sandbox,
);

const countries = sandbox.self.CFCS_COUNTRIES;
const regionLib = sandbox.self.CFCSRegionLib;
const regions = sandbox.self.CFCS_ICPC_REGIONS;

test("defines the eight ICPC regions and maps every inhabited Codeforces country once", () => {
  assert.deepEqual(
    Array.from(regions, (r) => r.id),
    [
      "ACPC",
      "ASIA_EAST",
      "ASIA_PACIFIC",
      "ASIA_WEST",
      "EUROPE",
      "LATIN_AMERICA",
      "NORTH_AMERICA",
      "NORTHERN_EURASIA",
    ],
  );

  const mapped = regions.flatMap((r) => r.countries);
  assert.equal(
    new Set(mapped).size,
    mapped.length,
    "each country belongs to only one region",
  );
  for (const country of mapped)
    assert.ok(
      countries.includes(country),
      `${country} must be a Codeforces country`,
    );

  const unmapped = Array.from(countries).filter(
    (c) => !regionLib.regionForCountry(c),
  );
  assert.deepEqual(unmapped.sort(), [
    "Antarctica",
    "British Indian Ocean Territory",
    "Heard Island and McDonald Islands",
    "South Georgia and the South Sandwich Islands",
    "United States Minor Outlying Islands",
  ]);

  for (const region of regions) {
    assert.ok(region.label.length > 0);
    assert.ok(region.title.startsWith("ICPC "));
    assert.ok(region.description.length > 0);
    assert.equal(region.countrySet.size, region.countries.length);
  }
});

test("ACPC (Africa & Arab) contains all African countries and all Arab Asian countries", () => {
  const african = [
    "Algeria",
    "Angola",
    "Burkina Faso",
    "Cabo Verde",
    "Cameroon",
    "Central African Republic",
    "Chad",
    "Comoros",
    "Djibouti",
    "Egypt",
    "Eritrea",
    "Ethiopia",
    "Ghana",
    "Ivory Coast",
    "Kenya",
    "Lesotho",
    "Libya",
    "Madagascar",
    "Malawi",
    "Mauritania",
    "Mauritius",
    "Morocco",
    "Niger",
    "Nigeria",
    "Reunion",
    "Rwanda",
    "Senegal",
    "Seychelles",
    "Somalia",
    "South Africa",
    "South Sudan",
    "Sudan",
    "Tunisia",
    "Uganda",
    "Western Sahara",
    "Zambia",
    "Zimbabwe",
  ];
  const arabAsian = [
    "Bahrain",
    "Iraq",
    "Jordan",
    "Kuwait",
    "Lebanon",
    "Oman",
    "Palestinian Territory",
    "Qatar",
    "Saudi Arabia",
    "Syria",
    "United Arab Emirates",
    "Yemen",
  ];
  for (const country of [...african, ...arabAsian]) {
    assert.equal(
      regionLib.regionForCountry(country),
      "ACPC",
      `${country} should be ACPC`,
    );
  }
  const acpc = regionLib.get("ACPC");
  assert.equal(acpc.countries.length, african.length + arabAsian.length);
  assert.equal(acpc.label, "Africa & Arab (ACPC)");
  assert.equal(acpc.short, "ACPC");
  assert.match(acpc.description, /Arab countries and all African countries/);

  // Countries that are often mistaken for ACPC are in other ICPC regions.
  assert.equal(regionLib.regionForCountry("India"), "ASIA_WEST");
  assert.equal(regionLib.regionForCountry("Iran"), "ASIA_WEST");
  assert.equal(regionLib.regionForCountry("Turkey"), "EUROPE");
  assert.equal(regionLib.regionForCountry("Cyprus"), "EUROPE");
  assert.equal(regionLib.regionForCountry("France"), "EUROPE");
});

test("countries are assigned to their ICPC regions (spot checks)", () => {
  const expected = {
    China: "ASIA_EAST",
    "Hong Kong": "ASIA_EAST",
    Macao: "ASIA_EAST",
    Mongolia: "ASIA_EAST",
    "North Korea": "ASIA_EAST",
    Japan: "ASIA_PACIFIC",
    "South Korea": "ASIA_PACIFIC",
    Taiwan: "ASIA_PACIFIC",
    Vietnam: "ASIA_PACIFIC",
    Thailand: "ASIA_PACIFIC",
    Indonesia: "ASIA_PACIFIC",
    Australia: "ASIA_PACIFIC",
    "New Zealand": "ASIA_PACIFIC",
    India: "ASIA_WEST",
    Bangladesh: "ASIA_WEST",
    Pakistan: "ASIA_WEST",
    Iran: "ASIA_WEST",
    "Sri Lanka": "ASIA_WEST",
    Nepal: "ASIA_WEST",
    Afghanistan: "ASIA_WEST",
    Bhutan: "ASIA_WEST",
    "United Kingdom": "EUROPE",
    Germany: "EUROPE",
    Ukraine: "EUROPE",
    Moldova: "EUROPE",
    Turkey: "EUROPE",
    Cyprus: "EUROPE",
    Russia: "NORTHERN_EURASIA",
    Belarus: "NORTHERN_EURASIA",
    Armenia: "NORTHERN_EURASIA",
    Azerbaijan: "NORTHERN_EURASIA",
    Georgia: "NORTHERN_EURASIA",
    Kazakhstan: "NORTHERN_EURASIA",
    Kyrgyzstan: "NORTHERN_EURASIA",
    Tajikistan: "NORTHERN_EURASIA",
    Turkmenistan: "NORTHERN_EURASIA",
    Uzbekistan: "NORTHERN_EURASIA",
    Mexico: "LATIN_AMERICA",
    Brazil: "LATIN_AMERICA",
    Argentina: "LATIN_AMERICA",
    Cuba: "LATIN_AMERICA",
    Jamaica: "LATIN_AMERICA",
    "Costa Rica": "LATIN_AMERICA",
    "Trinidad and Tobago": "LATIN_AMERICA",
    "United States": "NORTH_AMERICA",
    Canada: "NORTH_AMERICA",
    Bermuda: "NORTH_AMERICA",
    Egypt: "ACPC",
    Nigeria: "ACPC",
    "South Africa": "ACPC",
    "Saudi Arabia": "ACPC",
    "United Arab Emirates": "ACPC",
  };
  for (const [country, regionId] of Object.entries(expected)) {
    assert.equal(regionLib.regionForCountry(country), regionId, country);
  }
  assert.equal(regionLib.regionForCountry("Antarctica"), "");
  assert.equal(regionLib.regionForCountry("Not a country"), "");
});

test("region share-link ids and aliases canonicalize", () => {
  assert.equal(regionLib.canonicalId("ACPC"), "ACPC");
  assert.equal(regionLib.canonicalId("acpc"), "ACPC");
  assert.equal(regionLib.canonicalId("Africa & Arab"), "ACPC");
  assert.equal(regionLib.canonicalId("Africa & Arab (ACPC)"), "ACPC");
  assert.equal(regionLib.canonicalId("africa-arab"), "ACPC");
  assert.equal(regionLib.canonicalId("africaarab"), "ACPC");
  assert.equal(regionLib.canonicalId("ICPC Africa & Arab (ACPC)"), "ACPC");
  assert.equal(regionLib.canonicalId("asia-east"), "ASIA_EAST");
  assert.equal(regionLib.canonicalId("Asia East"), "ASIA_EAST");
  assert.equal(regionLib.canonicalId("ASIA_PACIFIC"), "ASIA_PACIFIC");
  assert.equal(regionLib.canonicalId("asia west"), "ASIA_WEST");
  assert.equal(regionLib.canonicalId("Europe"), "EUROPE");
  assert.equal(regionLib.canonicalId("latin-america"), "LATIN_AMERICA");
  assert.equal(regionLib.canonicalId("North America"), "NORTH_AMERICA");
  assert.equal(regionLib.canonicalId("northern-eurasia"), "NORTHERN_EURASIA");
  assert.equal(regionLib.canonicalId("unknown"), "");
  assert.equal(regionLib.canonicalId(""), "");
  assert.equal(regionLib.canonicalId(null), "");

  assert.equal(regionLib.get("acpc").id, "ACPC");
  assert.equal(regionLib.get("latin-america").label, "Latin America");
  assert.equal(regionLib.get("nope"), null);
});
