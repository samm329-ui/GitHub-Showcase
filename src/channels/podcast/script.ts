import { createHash } from "node:crypto";
import { PodcastError } from "./errors.js";
import { defaultLlm, parseLlmJson } from "./understand.js";
import type { Claim, LlmCall, ScriptMode, ScriptResult, Transcript, Understanding } from "./types.js";

export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function estimateSeconds(script: string, wpm = 137): number {
  const words = script.match(/[\p{L}\p{N}']+/gu)?.length ?? 0;
  return words / wpm * 60;
}

export function clampTitle(title: string, maxWords = 6): { title: string; truncated: boolean } {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return { title: words.join(" "), truncated: false };
  return { title: words.slice(0, maxWords).join(" "), truncated: true };
}

export function validateClaims(claims: Claim[], transcript: Transcript): Claim[] {
  const ids = new Set(transcript.segments.map(s => s.id));
  return claims.map(c => ({
    ...c,
    text: c.text.trim(),
    segmentIds: (c.segmentIds ?? []).filter(id => ids.has(id)),
    anchorPhrases: c.anchorPhrases ?? [],
  })).filter(c => c.text.length > 0);
}

export function parseScript(raw: Record<string, unknown>, mode: ScriptMode, category: string, transcript: Transcript): ScriptResult {
  const script = typeof raw.script === "string" ? raw.script.trim() : "";
  if (!script) throw new PodcastError("LLM_RESPONSE_INVALID", "script generation returned empty script");
  const rawClaims = Array.isArray(raw.claims) ? raw.claims : [];
  const claims: Claim[] = rawClaims.map((c: any) => ({
    text: String(c?.text ?? ""),
    type: String(c?.type ?? "argument"),
    segmentIds: Array.isArray(c?.segmentIds) ? c.segmentIds.filter((x: unknown) => typeof x === "string") : [],
    anchorPhrases: Array.isArray(c?.anchorPhrases) ? c.anchorPhrases.filter((x: unknown) => typeof x === "string") : [],
    illustrative: c?.illustrative === true,
  }));
  const { title, truncated } = clampTitle(typeof raw.title === "string" && raw.title ? raw.title : category);
  void truncated;
  const result: ScriptResult = {
    mode,
    category,
    title,
    script,
    claims: validateClaims(claims, transcript),
    estimatedDurationSeconds: estimateSeconds(script),
    evidenceStatus: "unchecked",
  };
  result.sha256 = sha256Text(script);
  return result;
}

export async function generateScript(opts: {
  mode: ScriptMode;
  understanding: Understanding;
  transcript: Transcript;
  llm?: LlmCall;
  targetSeconds?: number;
  maximumSeconds?: number;
  tighten?: boolean;
  failingClaims?: string[];
}): Promise<ScriptResult> {
  const llm = opts.llm ?? defaultLlm;
  const target = opts.targetSeconds ?? 110;
  const max = opts.maximumSeconds ?? 125;
  const targetWords = Math.round((opts.tighten ? max * 0.82 : target) * 137 / 60);
  const u = opts.understanding;
  const completion = await llm([
    {
      role: "system",
      content:
        "You write a short English narration script from a structured understanding of a source transcript. Respond with ONLY JSON. " +
        (opts.mode === "faithful"
          ? "FAITHFUL mode: reconstruct the source argument in clear English preserving meaning, reasoning order, qualifications and Sanskrit terms. Do not introduce unsupported conclusions, quotations, or scripture references."
          : "COMMENTARY mode: write original commentary inspired by the central idea, with fresh everyday examples clearly illustrative only. Do not copy substantial source passages, fabricate quotations, or invent doctrine/scripture conclusions."),
    },
    {
      role: "user",
      content:
        `Understanding: ${JSON.stringify(u)}\n\n` +
        `Target about ${targetWords} words (must stay under ~${max} seconds spoken). Title max 6 words.\n` +
        (opts.failingClaims?.length ? `Previous attempt failed evidence for these claims — fix or remove them: ${opts.failingClaims.join(" | ")}\n` : "") +
        `Return JSON: {"title":"","script":"","claims":[{"text":"one substantive sentence from script","type":"argument|example|scripture|conclusion","segmentIds":["seg-0001"],"anchorPhrases":["exact phrase from that segment"],"illustrative":false}]}\n` +
        `Every substantive sentence in script must appear as a claim with transcript segment IDs + anchor phrases.\n` +
        `Transcript segments available: ${opts.transcript.segments.slice(0, 400).map(s => s.id).join(", ")}`,
    },
  ]);
  const raw = parseLlmJson(completion.content, "script generation");
  return parseScript(raw, opts.mode, u.category, opts.transcript);
}

/** Beat-split a script into narration beats (sentences grouped to <=~28 words). */
export function beatSplit(script: string): string[] {
  const sentences = script.match(/[^.!?\n]+[.!?]+["']?|[^.!?\n]+$/g)?.map(s => s.trim()).filter(Boolean) ?? [script.trim()];
  const beats: string[] = [];
  let cur = "";
  for (const s of sentences) {
    const words = s.split(/\s+/).length;
    const curWords = cur ? cur.split(/\s+/).length : 0;
    if (cur && curWords + words > 28) { beats.push(cur); cur = s; }
    else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) beats.push(cur);
  return beats.filter(Boolean);
}
