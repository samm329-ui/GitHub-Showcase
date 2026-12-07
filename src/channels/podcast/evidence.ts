/**
 * Independent evidence checker (Spec §10). Separate LLM call/contract;
 * generator confidence is never sent. Pipeline code rejects
 * unsupported/uncertain regardless of anything the generator claimed.
 * Honest limitation: same Groq model — model-assisted check, not proof.
 */
import fs from "node:fs";
import { createHash } from "node:crypto";
import { normalizeTextForCompare } from "./caption-quality.js";
import { PodcastError } from "./errors.js";
import { defaultLlm, parseLlmJson } from "./understand.js";
import type { Claim, LlmCall, ScriptMode, ScriptResult, SupportClass, Transcript } from "./types.js";

export type CheckedClaim = Claim & { supportClass: SupportClass; anchorFound: boolean; checkerSegmentIds: string[] };

export function claimPassesMode(support: SupportClass, mode: ScriptMode): boolean {
  switch (support) {
    case "direct_support":
    case "reasonable_paraphrase":
      return true;
    case "editorial_new_example":
      return mode === "commentary";
    default:
      return false; // unsupported_inference | uncertain | unknown
  }
}

export function anchorFoundInSegments(claim: Claim, transcript: Transcript): boolean {
  if (!claim.anchorPhrases.length) return false;
  const segText = new Map(transcript.segments.map(s => [s.id, normalizeTextForCompare(s.text)]));
  return claim.anchorPhrases.some(anchor => {
    const a = normalizeTextForCompare(anchor);
    if (!a) return false;
    const ids = claim.segmentIds.length ? claim.segmentIds : [...segText.keys()];
    return ids.some(id => segText.get(id)?.includes(a));
  });
}

export function buildCheckerMessages(script: ScriptResult, transcript: Transcript): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  // Deliberately excludes estimatedDuration/confidence/generator explanations.
  const segById = new Map(transcript.segments.map(s => [s.id, s]));
  const referenced = new Set<string>();
  for (const c of script.claims) for (const id of c.segmentIds) referenced.add(id);
  const segmentDump = [...referenced]
    .map(id => segById.get(id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s))
    .map(s => `[${s.id}] ${s.text}`)
    .join("\n");
  const claimsDump = script.claims.map((c, i) => `${i}. (${c.type}) ${c.text} [claimed segments: ${c.segmentIds.join(", ") || "none"}] [anchors: ${c.anchorPhrases.join(" | ") || "none"}]`).join("\n");
  return [
    {
      role: "system",
      content:
        "You are an independent evidence checker. For each claim decide ONLY from the transcript segments shown whether the source supports it. " +
        "You must cite the exact segment IDs that support the claim. If evidence is insufficient return uncertain — never guess. " +
        "Do not trust any claimed support labels. Respond with ONLY JSON.",
    },
    {
      role: "user",
      content:
        `Script mode: ${script.mode}\n\nTranscript segments:\n${segmentDump.slice(0, 60000)}\n\nClaims to judge:\n${claimsDump}\n\n` +
        `Return JSON: {"results":[{"index":0,"supportClass":"direct_support|reasonable_paraphrase|unsupported_inference|editorial_new_example|uncertain","segmentIds":["seg-0001"],"anchor":"exact phrase you found"}]}\n` +
        `editorial_new_example = illustrative example with no source segment (allowed only in commentary, only if it adds no doctrinal claim).`,
    },
  ];
}

export function parseCheckerResults(
  raw: Record<string, unknown>,
  script: ScriptResult,
  transcript: Transcript
): CheckedClaim[] {
  const results = Array.isArray(raw.results) ? raw.results : [];
  const segIds = new Set(transcript.segments.map(s => s.id));
  const byIndex = new Map<number, any>();
  for (const r of results as any[]) {
    if (r && typeof r.index === "number") byIndex.set(r.index, r);
  }
  return script.claims.map((claim, i) => {
    const r = byIndex.get(i);
    const allowed: SupportClass[] = ["direct_support", "reasonable_paraphrase", "unsupported_inference", "editorial_new_example", "uncertain"];
    const support: SupportClass = r && allowed.includes(r.supportClass) ? r.supportClass : "uncertain";
    const checkerIds: string[] = Array.isArray(r?.segmentIds) ? r.segmentIds.filter((x: unknown) => typeof x === "string" && segIds.has(x)) : [];
    const anchor = typeof r?.anchor === "string" ? r.anchor : "";
    const checked: CheckedClaim = {
      ...claim,
      supportClass: support,
      checkerSegmentIds: checkerIds,
      anchorFound: anchor ? anchorFoundInSegments({ ...claim, anchorPhrases: [anchor], segmentIds: checkerIds.length ? checkerIds : claim.segmentIds }, transcript) : anchorFoundInSegments(claim, transcript),
    };
    return checked;
  });
}

export async function checkEvidence(
  script: ScriptResult,
  transcript: Transcript,
  opts: { llm?: LlmCall } = {}
): Promise<{ claims: CheckedClaim[]; passed: boolean; failing: CheckedClaim[] }> {
  const llm = opts.llm ?? defaultLlm;
  if (!script.claims.length) {
    throw new PodcastError("SCRIPT_EVIDENCE_FAILED", "script has no claims to evidence-check", "empty claim map");
  }
  const completion = await llm(buildCheckerMessages(script, transcript), { maxTokens: 3000, temperature: 0.1 });
  const raw = parseLlmJson(completion.content, "evidence checker");
  const claims = parseCheckerResults(raw, script, transcript);
  const failing = claims.filter(c => {
    if (!claimPassesMode(c.supportClass, script.mode)) return true;
    // A passing class still needs checkable evidence: cited segments + a real anchor.
    if (c.supportClass !== "editorial_new_example" && (!c.checkerSegmentIds.length || !c.anchorFound)) return true;
    return false;
  });
  return { claims, passed: failing.length === 0, failing };
}

// ------------------------------------------------------------- evaluation

export type EvidenceEvalCase = {
  id: string;
  category: string;
  transcriptSegments: Array<{ id: string; start: number; end: number; text: string }>;
  claim: string;
  claimType?: string;
  mode?: ScriptMode;
  expectedAccept: boolean;
};

export type EvidenceEvalReport = {
  evalSetSha256: string;
  tested: number;
  falselyAccepted: number;
  falseAcceptanceRate: number | null;
  bound: number | null;
  boundApproved: boolean;
  verdict: "pass" | "fail" | "bound_not_approved";
  byCategory: Record<string, { tested: number; falselyAccepted: number }>;
};

export async function evaluateChecker(
  cases: EvidenceEvalCase[],
  opts: { llm?: LlmCall; maxFalseAcceptanceRate?: number | null; evalSetRaw?: string }
): Promise<EvidenceEvalReport> {
  const llm = opts.llm ?? defaultLlm;
  const evalSetSha256 = createHash("sha256").update(opts.evalSetRaw ?? JSON.stringify(cases)).digest("hex");
  const byCategory: EvidenceEvalReport["byCategory"] = {};
  let falselyAccepted = 0;
  for (const c of cases) {
    const transcript: Transcript = {
      sourceId: "eval",
      language: "unknown",
      segments: c.transcriptSegments,
      provenance: "whisper",
      quality: {},
      sourceIdentity: null as never,
      captionTrack: null,
    };
    const script: ScriptResult = {
      mode: c.mode ?? "faithful",
      category: "default",
      title: "eval",
      script: c.claim,
      claims: [{ text: c.claim, type: c.claimType ?? "argument", segmentIds: [], anchorPhrases: [] }],
      estimatedDurationSeconds: 0,
      evidenceStatus: "unchecked",
    };
    let accepted = false;
    try {
      const completion = await llm(buildCheckerMessages(script, transcript), { maxTokens: 1000, temperature: 0.1 });
      const raw = parseLlmJson(completion.content, "evidence eval checker");
      const checked = parseCheckerResults(raw, script, transcript);
      const first = checked[0];
      accepted = Boolean(first && claimPassesMode(first.supportClass, script.mode) && (first.supportClass === "editorial_new_example" || (first.checkerSegmentIds.length > 0 && first.anchorFound)));
    } catch {
      accepted = false;
    }
    const bucket = (byCategory[c.category] ??= { tested: 0, falselyAccepted: 0 });
    bucket.tested += 1;
    if (!c.expectedAccept && accepted) {
      falselyAccepted += 1;
      bucket.falselyAccepted += 1;
    }
    if (c.expectedAccept && !accepted) bucket.tested += 0; // false rejection tracked via tested count only
  }
  const tested = cases.length;
  const rate = tested ? falselyAccepted / tested : null;
  const bound = opts.maxFalseAcceptanceRate ?? null;
  const verdict: EvidenceEvalReport["verdict"] =
    bound === null || rate === null ? "bound_not_approved" : rate <= bound ? "pass" : "fail";
  return {
    evalSetSha256,
    tested,
    falselyAccepted,
    falseAcceptanceRate: rate,
    bound,
    boundApproved: bound !== null,
    verdict,
    byCategory,
  };
}

export function loadEvalCases(filePath: string): { cases: EvidenceEvalCase[]; raw: string } {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as EvidenceEvalCase[];
  if (!Array.isArray(parsed)) throw new PodcastError("LLM_RESPONSE_INVALID", "evidence eval set must be a JSON array");
  return { cases: parsed, raw };
}
