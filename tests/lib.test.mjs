import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const lib = require("../src/lib.js");

test("chunkHandles keeps every batch within the 65,000-char / 10,000-handle limits", () => {
  assert.deepEqual(lib.chunkHandles([]), []);

  const handles = Array.from({ length: 20000 }, (_, i) => `user_${String(i).padStart(6, "0")}`);
  const chunks = lib.chunkHandles(handles);
  assert.equal(chunks.flat().join("\u0000"), handles.join("\u0000"));
  assert.ok(chunks.length >= 4);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 10000);
    assert.ok(lib.serializeHandles(chunk).length <= lib.USER_CHUNK_MAX_CHARS);
    assert.ok(chunk.length > 0);
  }
});

test("chunkHandles accounts for separators and enforces the handle count", () => {
  // "a" * 10000 joined by ";" = 19,999 chars -> one batch
  const shortHandles = Array.from({ length: 10000 }, (_, i) => String.fromCharCode(97 + (i % 26)) + (i % 10));
  const chunks = lib.chunkHandles(shortHandles);
  // Some handles repeat, that's fine for chunking; separator accounting must stay exact.
  assert.equal(chunks.flat().length, shortHandles.length);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 10000);
    assert.ok(lib.serializeHandles(chunk).length <= lib.USER_CHUNK_MAX_CHARS);
  }

  // Long handles force more batches even though the count is small.
  const longHandles = Array.from({ length: 100 }, (_, i) => "x".repeat(1000) + i);
  const longChunks = lib.chunkHandles(longHandles);
  assert.ok(longChunks.length >= 2);
  for (const chunk of longChunks) {
    assert.ok(lib.serializeHandles(chunk).length <= lib.USER_CHUNK_MAX_CHARS);
  }
});

test("formatScore trims trailing zeros and handles invalid input", () => {
  assert.equal(lib.formatScore(496.0), "496");
  assert.equal(lib.formatScore(492.5), "492.5");
  assert.equal(lib.formatScore(492.5), "492.5");
  assert.equal(lib.formatScore(0.333), "0.33");
  assert.equal(lib.formatScore(0), "0");
  assert.equal(lib.formatScore(null), "0");
  assert.equal(lib.formatScore(NaN), "0");
});

test("formatTime matches the Codeforces HH:MM contest clock", () => {
  assert.equal(lib.formatTime(5), "00:00");
  assert.equal(lib.formatTime(114), "00:01");
  assert.equal(lib.formatTime(300), "00:05");
  assert.equal(lib.formatTime(5760), "01:36");
  assert.equal(lib.formatTime(3661), "01:01");
  assert.equal(lib.formatTime(null), "");
  assert.equal(lib.formatTime(-1), "");
});

test("buildPageList returns compact pagination ranges with ellipses", () => {
  assert.deepEqual(lib.buildPageList(1, 1), [1]);
  assert.deepEqual(lib.buildPageList(3, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(lib.buildPageList(1, 8), [1, 2, 3, 4, "…", 8]);
  assert.deepEqual(lib.buildPageList(2, 20), [1, 2, 3, 4, "…", 20]);
  assert.deepEqual(lib.buildPageList(5, 20), [1, "…", 4, 5, 6, "…", 20]);
  assert.deepEqual(lib.buildPageList(19, 20), [1, "…", 17, 18, 19, 20]);
  assert.deepEqual(lib.buildPageList(20, 20), [1, "…", 17, 18, 19, 20]);
  // Clamps out-of-range input.
  assert.ok(lib.buildPageList(0, 20).includes(1));
  assert.ok(lib.buildPageList(99, 20).includes(20));
});

test("ratingClass follows Codeforces rating tiers", () => {
  assert.equal(lib.ratingClass(null), "cfcs-user-unrated");
  assert.equal(lib.ratingClass(1199), "cfcs-user-newbie");
  assert.equal(lib.ratingClass(1200), "cfcs-user-pupil");
  assert.equal(lib.ratingClass(1400), "cfcs-user-specialist");
  assert.equal(lib.ratingClass(1600), "cfcs-user-expert");
  assert.equal(lib.ratingClass(1900), "cfcs-user-candidate-master");
  assert.equal(lib.ratingClass(2100), "cfcs-user-master");
  assert.equal(lib.ratingClass(2400), "cfcs-user-grandmaster");
  assert.equal(lib.ratingClass(3000), "cfcs-user-legendary");
  assert.equal(lib.ratingClass(3722), "cfcs-user-legendary");
});

test("rankTitleForRating returns Codeforces rank titles for contest-time ratings", () => {
  assert.equal(lib.rankTitleForRating(null), "");
  assert.equal(lib.rankTitleForRating(0), "");
  assert.equal(lib.rankTitleForRating(1199), "newbie");
  assert.equal(lib.rankTitleForRating(1200), "pupil");
  assert.equal(lib.rankTitleForRating(1456), "specialist");
  assert.equal(lib.rankTitleForRating(1890), "expert");
  assert.equal(lib.rankTitleForRating(2036), "candidate master");
  assert.equal(lib.rankTitleForRating(2100), "master");
  assert.equal(lib.rankTitleForRating(2300), "international master");
  assert.equal(lib.rankTitleForRating(2400), "grandmaster");
  assert.equal(lib.rankTitleForRating(2600), "international grandmaster");
  assert.equal(lib.rankTitleForRating(3000), "legendary grandmaster");
  assert.equal(lib.rankTitleForRating(3722), "legendary grandmaster");
});

test("normalizeContestId only accepts numeric ids", () => {
  assert.equal(lib.normalizeContestId("2000"), "2000");
  assert.equal(lib.normalizeContestId(" 123 "), "123");
  assert.equal(lib.normalizeContestId("../etc"), "");
  assert.equal(lib.normalizeContestId(""), "");
  assert.equal(lib.normalizeContestId(null), "");
});

test("computeFirstSolvers picks the earliest accepted time per problem in the scope", () => {
  const top = { rank: 1, results: [[1, 0, 600], [1, 1, 900], [0, 2, null]] };
  const second = { rank: 2, results: [[1, 0, 120], [1, 0, 120], [1, 0, 50]] };
  const third = { rank: 3, results: [[1, 0, 120], [1, 0, 300], [0, 1, null]] };
  const rows = [top, second, third];

  const first = lib.computeFirstSolvers(rows, 3);
  assert.equal(first[0], second, "problem A: fastest solve wins even when ranked lower");
  assert.equal(first[1], second, "problem B: 120s is earliest");
  assert.equal(first[2], second, "problem C: only accepted solve wins");

  // Exact time tie goes to the earlier (higher-ranked) row.
  const tieA = { rank: 1, results: [[1, 0, 100]] };
  const tieB = { rank: 2, results: [[1, 0, 100]] };
  assert.equal(lib.computeFirstSolvers([tieA, tieB], 1)[0], tieA);

  // Unsolved, rejected-only and null-time entries are ignored.
  const noSolve = { rank: 1, results: [[0, 3, null], [0, 0, null], [0, 0, null]] };
  const unsolved = lib.computeFirstSolvers([noSolve], 3);
  assert.deepEqual(unsolved, [null, null, null]);

  // Partial scores still count in non-ICPC contests, and a missing best time is skipped.
  const partial = { rank: 1, results: [[492.5, 0, 80], [0, 0, null]] };
  const missingTime = { rank: 2, results: [[100, 0, null], [0, 0, null]] };
  const partialFirst = lib.computeFirstSolvers([missingTime, partial], 2);
  assert.equal(partialFirst[0], partial);
  assert.equal(partialFirst[1], null);
  assert.deepEqual(lib.computeFirstSolvers([], 4), [null, null, null, null]);
});
