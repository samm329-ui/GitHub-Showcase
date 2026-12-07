import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { classifyTextLanguage, reconcileChunkSegments, scoreCaptions, tokenF1 } from "../src/channels/podcast/caption-quality.js";
import type { TranscriptSegment } from "../src/channels/podcast/types.js";

function segs(list: Array<[number, number, string]>): TranscriptSegment[] {
  return list.map(([start, end, text], i) => ({ id: `seg-${String(i + 1).padStart(4, "0")}`, start, end, text }));
}

describe("language evidence", () => {
  test("devanagari hindi", () => {
    assert.equal(classifyTextLanguage("यह सत्य है और यही धर्म है").language, "hi");
  });
  test("romanized hindi is not english", () => {
    const r = classifyTextLanguage("yeh sach hai aur yahi dhyan hai tumhe kya pata hai");
    assert.equal(r.language, "hi");
  });
  test("english", () => {
    assert.equal(classifyTextLanguage("this is the truth and it is what we have to understand").language, "en");
  });
  test("mixed code-switch", () => {
    const r = classifyTextLanguage("yeh bilkul true hai and this is the real sach");
    assert.equal(r.language, "mixed");
  });
  test("uncertain on names/short text", () => {
    assert.equal(classifyTextLanguage("Acharya Prashant").language, "uncertain");
  });
});

describe("caption scoring", () => {
  test("speech-basis: long silence does not penalise good captions", () => {
    // 5-min video, speech only 100–130s, captions cover speech fully.
    const score = scoreCaptions({
      segments: segs([[100, 115, "yeh sach hai aur yahi dhyan hai tumhe kya pata hai yehi baat hai"], [115, 130, "tum apne mann ko dekho aur samjho sach kya hai"]]),
      durationSeconds: 300,
      speechIntervals: [{ start: 100, end: 130 }],
      trackKind: "manual",
      trackLanguage: "hi",
    });
    assert.equal(score.metricsBasis, "speech");
    assert.equal(score.coverage, 1);
    assert.equal(score.suitable, true);
  });
  test("zero speech runs is undefined, never a pass", () => {
    const score = scoreCaptions({
      segments: segs([[0, 5, "yeh sach hai aur yahi baat hai tumhe kya pata hai"]]),
      durationSeconds: 60,
      speechIntervals: [],
      trackKind: "manual",
      trackLanguage: "hi",
    });
    assert.equal(score.coverage, null);
    assert.equal(score.suitable, false);
    assert.ok(score.hardFailures.includes("zero_speech_runs"));
  });
  test("invalid VAD falls back to duration proxy and is flagged", () => {
    const score = scoreCaptions({
      segments: segs([[0, 30, "yeh sach hai aur yahi dhyan hai tumhe kya pata hai yehi baat hai sach"]]),
      durationSeconds: 60,
      speechIntervals: [{ start: 50, end: 10 }], // malformed
      trackKind: "manual",
      trackLanguage: "hi",
    });
    assert.equal(score.vadInvalid, true);
    assert.equal(score.metricsBasis, "duration_proxy");
  });
  test("translated track never counts as spoken-language evidence", () => {
    const score = scoreCaptions({
      segments: segs([[0, 55, "this is the truth and that is what we have to understand from it"]]),
      durationSeconds: 60,
      speechIntervals: null,
      trackKind: "translated",
      trackLanguage: "en",
    });
    assert.equal(score.sourceLanguageMatch, "not_assessed_translated");
    assert.notEqual(score.languageMatchTranslated, null);
  });
  test("duplicate-heavy captions hard-fail", () => {
    const many = Array.from({ length: 10 }, () => ({ start: 0, end: 1, text: "same line again and again" }));
    const score = scoreCaptions({
      segments: many.map((s, i) => ({ id: `seg-${i}`, start: i * 2, end: i * 2 + 1, text: "same line again and again" })),
      durationSeconds: 30,
      speechIntervals: null,
      trackKind: "automatic",
      trackLanguage: "en",
    });
    assert.equal(score.suitable, false);
    assert.ok(score.hardFailures.some(f => f.startsWith("duplicate_ratio")));
  });
});

describe("chunk reconciliation (§8.4)", () => {
  test("token F1", () => {
    assert.equal(tokenF1("hello world test", "hello world test"), 1);
    assert.ok(tokenF1("hello world test", "hello test") > 0.6);
    assert.equal(tokenF1("alpha beta", "gamma delta"), 0);
  });
  test("overlap duplicates removed once, boundary sentence kept once", () => {
    const raw = [
      { id: "", start: 40, end: 44, text: "yeh baat tumhe samajhni chahiye bilkul", chunkIndex: 0, chunkStart: 0, chunkEnd: 45 },
      { id: "", start: 40.2, end: 44.1, text: "yeh baat tumhe samajhni chahiye bilkul", chunkIndex: 1, chunkStart: 42, chunkEnd: 87 },
      { id: "", start: 44.5, end: 47, text: "aur yahi sach hai", chunkIndex: 1, chunkStart: 42, chunkEnd: 87 },
    ];
    const { segments } = reconcileChunkSegments(raw as never);
    assert.equal(segments.length, 2);
    assert.ok(segments[0]!.start < segments[1]!.start);
    assert.ok(segments[1]!.start >= segments[0]!.end - 0.001);
  });
});
