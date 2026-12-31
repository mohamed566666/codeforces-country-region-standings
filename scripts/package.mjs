#!/usr/bin/env node
/**
 * Build the distributable extension zip with zero external dependencies.
 *
 * Output: dist/codeforces-country-region-standings-v<manifest.version>.zip
 * Archive root contains manifest.json, src/, assets/, README.md, CHANGELOG.md
 * and LICENSE — ready to extract and load as an unpacked Chromium extension.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const outDir = path.join(root, "dist");
const outFile = path.join(outDir, `codeforces-country-region-standings-v${manifest.version}.zip`);

// ---------------------------------------------------------------------------
// Collect files
// ---------------------------------------------------------------------------
const entries = [];
const add = (rel) => entries.push(rel.replace(/\\/g, "/"));

function walk(relDir) {
  const absDir = path.join(root, relDir);
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = path.posix.join(relDir, entry.name);
    if (entry.isDirectory()) walk(rel);
    else add(rel);
  }
}

for (const top of ["manifest.json", "README.md", "CHANGELOG.md", "LICENSE"]) {
  if (fs.existsSync(path.join(root, top))) add(top);
}
for (const dir of ["src", "assets"]) walk(dir);
entries.sort();

// ---------------------------------------------------------------------------
// Minimal deterministic ZIP writer (deflate, UTF-8 names, no extra fields)
// ---------------------------------------------------------------------------
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = crcTable[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const epoch = process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now();
const stamp = new Date(epoch);
const dosTime = ((stamp.getHours() & 31) << 11) | ((stamp.getMinutes() & 63) << 5) | ((stamp.getSeconds() >> 1) & 31);
const dosDate =
  (((Math.max(1980, stamp.getFullYear()) - 1980) & 127) << 9) |
  (((stamp.getMonth() + 1) & 15) << 5) |
  (stamp.getDate() & 31);

const localParts = [];
const centralParts = [];
let offset = 0;
let totalUncompressed = 0;
let totalCompressed = 0;

for (const rel of entries) {
  const data = fs.readFileSync(path.join(root, rel));
  const checksum = crc32(data);
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const payload = useDeflate ? deflated : data;
  const method = useDeflate ? 8 : 0;
  const name = Buffer.from(rel, "utf8");

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); // local file header signature
  local.writeUInt16LE(20, 4); // version needed to extract (2.0)
  local.writeUInt16LE(0x0800, 6); // general purpose flag: UTF-8 names
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(dosTime, 10);
  local.writeUInt16LE(dosDate, 12);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28); // extra field length
  localParts.push(local, name, payload);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); // central directory signature
  central.writeUInt16LE(0x031e, 4); // made by: UNIX, version 3.0
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(method, 10);
  central.writeUInt16LE(dosTime, 12);
  central.writeUInt16LE(dosDate, 14);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(payload.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt16LE(0, 30); // extra length
  central.writeUInt16LE(0, 32); // comment length
  central.writeUInt16LE(0, 34); // disk number start
  central.writeUInt16LE(0, 36); // internal attributes
  central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attributes: -rw-r--r--
  central.writeUInt32LE(offset, 42);
  centralParts.push(central, name);

  offset += local.length + name.length + payload.length;
  totalUncompressed += data.length;
  totalCompressed += payload.length;
}

const centralDirectory = Buffer.concat(centralParts);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); // end of central directory signature
end.writeUInt16LE(0, 4); // disk number
end.writeUInt16LE(0, 6); // central directory start disk
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(centralDirectory.length, 12);
end.writeUInt32LE(offset, 16);
end.writeUInt16LE(0, 20); // comment length

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, Buffer.concat([...localParts, centralDirectory, end]));

console.log(
  `Packaged ${entries.length} files -> ${path.relative(root, outFile)} (${(fs.statSync(outFile).size / 1024).toFixed(1)} KiB; ${(
    totalUncompressed / 1024
  ).toFixed(1)} KiB uncompressed, ${(totalCompressed / 1024).toFixed(1)} KiB payload)`
);
