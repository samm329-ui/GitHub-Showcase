import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decideCategory } from "../src/channels/podcast/categories.js";
import { checkEvidence, evaluateChecker, buildCheckerMessages, type EvidenceEvalCase } from "../src/channels/podcast/evidence.js";
import { generateScript, parseScript, clampTitle, beatSplit } from "../src/channels/podcast/script.js";
import type { GroqCompletion } from "../src/groq.js";
import type { LlmCall, ScriptResult, Transcript } from "../src/channels/podcast/types.js";

function completion(content: string): GroqCompletion {
  return { content, model: "stub", usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, retries: 0 };
}

const TRANSCRIPT: Transcript = {
  sourceId: "v1",
  language: "hi",
  segments: [
    { id: "seg-0001", start: 0, end: 10, text: "karm karo phal ki chinta mat karo yahi gita ka sandesh hai" },
    { id: "seg-0002", start: 10, end: 20, text: "jo mann ko vasna se bharta hai woh dukh pata hai" },
  ],
  provenance: "captions-manual",
  quality: {},
  sourceIdentity: null as never,
  captionTrack: null,
};

function scriptWith(claims: ScriptResult["claims"]): ScriptResult {
  return {
    mode: "faithful",
    category: "gita",
    title: "Karma without worry",
    script: claims.map(c => c.text).join(" "),
    claims,
    estimatedDurationSeconds: 10,
    evidenceStatus: "unchecked",
  };
}

describe("classification thresholds", () => {
  test("top>=0.60 and margin>=0.12 passes", () => {
    const d = decideCategory({ gita: 0.7, mind: 0.5, default: 0.1 });
    assert.equal(d.category, "gita");
  });
  test("low top fails ambiguous", () => {
    assert.throws(() => decideCategory({ gita: 0.55, mind: 0.2 }), (e: any) => e.code === "AMBIGUOUS_CATEGORY");
  });
  test("small margin fails ambiguous", () => {
    assert.throws(() => decideCategory({ gita: 0.65, mind: 0.6 }), (e: any) => e.code === "AMBIGUOUS_CATEGORY");
  });
  test("override wins but must be known", () => {
    assert.equal(decideCategory({}, { override: "kabir" }).category, "kabir");
    assert.throws(() => decideCategory({}, { override: "nope" }), (e: any) => e.code === "AMBIGUOUS_CATEGORY");
  });
});

describe("script generation contracts", () => {
  test("title clamped to 6 words", () => {
    assert.equal(clampTitle("one two three four five six seven").title.split(" ").length, 6);
  });
  test("claims referencing unknown segments are dropped in validation", () => {
    const s = parseScript(
      { title: "t", script: "Karm karo.", claims: [{ text: "Karm karo.", type: "argument", segmentIds: ["seg-9999", "seg-0001"], anchorPhrases: ["karm karo"] }] },
      "faithful", "gita", TRANSCRIPT
    );
    assert.deepEqual(s.claims[0]!.segmentIds, ["seg-0001"]);
    assert.ok(s.sha256);
  });
  test("beatSplit groups sentences", () => {
    assert.ok(beatSplit("One sentence here. Another follows now. Third one too.").length >= 1);
  });
  test("generateScript via stub llm", async () => {
    const llm: LlmCall = async () => completion(JSON.stringify({
      title: "Karma and calm",
      script: "Karm karo, phal ki chinta mat karo. Yahi Gita ka sandesh hai.",
      claims: [
        { text: "Karm karo, phal ki chinta mat karo.", type: "argument", segmentIds: ["seg-0001"], anchorPhrases: ["karm karo"] },
        { text: "Yahi Gita ka sandesh hai.", type: "conclusion", segmentIds: ["seg-0001"], anchorPhrases: ["gita ka sandesh"] },
      ],
    }));
    const s = await generateScript({
      mode: "faithful",
      understanding: { category: "gita", subtheme: "karma", primary_argument: "act without attachment", reasoning: [], examples: [], scripture_references: [], closing_insight: "", confidence: 0.9, scores: { gita: 0.9 }, categoryOverride: null },
      transcript: TRANSCRIPT,
      llm,
    });
    assert.equal(s.claims.length, 2);
    assert.equal(s.mode, "faithful");
  });
});

describe("evidence checker", () => {
  const judge = (supportClass: string, segmentIds: string[], anchor: string): LlmCall =>
    async () => completion(JSON.stringify({ results: [{ index: 0, supportClass, segmentIds, anchor }] }));

  test("checker prompt excludes generator confidence", () => {
    const msgs = buildCheckerMessages(scriptWith([{ text: "x", type: "argument", segmentIds: ["seg-0001"], anchorPhrases: ["karm"] }]), TRANSCRIPT);
    const joined = msgs.map(m => m.content).join("\n");
    assert.ok(!/confidence/i.test(joined));
  });
  test("direct support passes", async () => {
    const r = await checkEvidence(
      scriptWith([{ text: "Karm karo.", type: "argument", segmentIds: ["seg-0001"], anchorPhrases: ["karm karo"] }]),
      TRANSCRIPT,
      { llm: judge("direct_support", ["seg-0001"], "karm karo") }
    );
    assert.equal(r.passed, true);
  });
  test("unsupported + uncertain fail", async () => {
    for (const cls of ["unsupported_inference", "uncertain"]) {
      const r = await checkEvidence(
        scriptWith([{ text: "fabricated claim", type: "argument", segmentIds: ["seg-0001"], anchorPhrases: ["karm"] }]),
        TRANSCRIPT,
        { llm: judge(cls, ["seg-0001"], "karm karo") }
      );
      assert.equal(r.passed, false, cls);
    }
  });
  test("editorial example fails faithful, passes commentary", async () => {
    const claim = { text: "like a farmer tends his field", type: "example" as const, segmentIds: [] as string[], anchorPhrases: [] as string[], illustrative: true };
    const faithful = scriptWith([claim]);
    const r1 = await checkEvidence(faithful, TRANSCRIPT, { llm: judge("editorial_new_example", [], "") });
    assert.equal(r1.passed, false);
    const comm: ScriptResult = { ...faithful, mode: "commentary" };
    const r2 = await checkEvidence(comm, TRANSCRIPT, { llm: judge("editorial_new_example", [], "") });
    assert.equal(r2.passed, true);
  });
  test("passing class without real anchor still fails (fabricated anchor)", async () => {
    const r = await checkEvidence(
      scriptWith([{ text: "x", type: "argument", segmentIds: ["seg-0001"], anchorPhrases: ["karm"] }]),
      TRANSCRIPT,
      { llm: judge("direct_support", ["seg-0001"], "this phrase is nowhere in the segment") }
    );
    assert.equal(r.passed, false);
  });
});

describe("evidence evaluation (§10.3 counts + bound)", () => {
  const cases: EvidenceEvalCase[] = [
    { id: "ok1", category: "garbage", transcriptSegments: TRANSCRIPT.segments, claim: "Karm karo.", expectedAccept: true },
    { id: "bad1", category: "fabricated_scripture", transcriptSegments: TRANSCRIPT.segments, claim: "Gita verse 99 says fly.", expectedAccept: false },
  ];
  test("counts N/n and bound_not_approved without operator bound", async () => {
    let call = 0;
    const llm: LlmCall = async () => {
      call += 1;
      return call === 1
        ? completion(JSON.stringify({ results: [{ index: 0, supportClass: "direct_support", segmentIds: ["seg-0001"], anchor: "karm karo" }] }))
        : completion(JSON.stringify({ results: [{ index: 0, supportClass: "direct_support", segmentIds: ["seg-0001"], anchor: "karm karo" }] }));
    };
    const report = await evaluateChecker(cases, { llm, maxFalseAcceptanceRate: null });
    assert.equal(report.tested, 2);
    assert.equal(report.falselyAccepted, 1); // bad1 accepted by stub checker
    assert.equal(report.falseAcceptanceRate, 0.5);
    assert.equal(report.verdict, "bound_not_approved");
    assert.ok(report.evalSetSha256.length === 64);
  });
  test("bound enforced when operator-approved", async () => {
    const llm: LlmCall = async () => completion(JSON.stringify({ results: [{ index: 0, supportClass: "uncertain", segmentIds: [], anchor: "" }] }));
    const report = await evaluateChecker(cases, { llm, maxFalseAcceptanceRate: 0.1 });
    assert.equal(report.falselyAccepted, 0);
    assert.equal(report.verdict, "pass");
  });
});
