import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sandbox = { self: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, "src", "data", "countries.js"), "utf8"), sandbox);
const countries = Array.from(sandbox.self.CFCS_COUNTRIES);
const codes = sandbox.self.CFCS_COUNTRY_CODES;

test("every Codeforces country has a flag code and bundled 24x24 PNG flag", () => {
  assert.equal(countries.length, 205);
  assert.equal(Object.keys(codes).length, countries.length);
  const flagDir = path.join(root, "assets", "flags");
  const files = fs.readdirSync(flagDir).filter((f) => f.endsWith(".png"));
  assert.equal(files.length, countries.length);

  let totalBytes = 0;
  for (const country of countries) {
    const code = codes[country];
    assert.match(code, /^[a-z]{2}$/, `${country} should have a two-letter flag code`);
    const file = path.join(flagDir, code + ".png");
    assert.ok(fs.existsSync(file), `missing flag for ${country} (${code}.png)`);
    const buf = fs.readFileSync(file);
    totalBytes += buf.length;
    assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${code}.png should be a PNG`);
    // PNG IHDR: width at byte 16..19, height at 20..23 (big-endian).
    assert.equal(buf.readUInt32BE(16), 24, `${code}.png width`);
    assert.equal(buf.readUInt32BE(20), 24, `${code}.png height`);
  }
  assert.ok(totalBytes < 300 * 1024, "bundled flags should stay small");
});

test("flag codes cover known examples", () => {
  assert.equal(codes.Egypt, "eg");
  assert.equal(codes["Saudi Arabia"], "sa");
  assert.equal(codes["United States"], "us");
  assert.equal(codes["South Korea"], "kr");
  assert.equal(codes["United Arab Emirates"], "ae");
  assert.equal(codes.Palestine, undefined);
  assert.equal(codes["Palestinian Territory"], "ps");
});
