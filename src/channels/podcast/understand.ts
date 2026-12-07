import { groqChatCompletion } from "../../groq.js";
import { CATEGORIES, CATEGORY_SCOPE, decideCategory, validateScores } from "./categories.js";
import { PodcastError } from "./errors.js";
import type { LlmCall, Transcript, Understanding } from "./types.js";

export const defaultLlm: LlmCall = (messages, options) =>
  groqChatCompletion(messages, { maxTokens: options?.maxTokens ?? 3000, temperature: options?.temperature ?? 0.4, log: () => undefined });

export function parseLlmJson(content: string, what: string): Record<string, unknown> {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
      } catch { /* fall through */ }
    }
    throw new PodcastError("LLM_RESPONSE_INVALID", `${what}: LLM did not return valid JSON`, content.slice(0, 400));
  }
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function parseUnderstanding(raw: Record<string, unknown>, transcript: Transcript, categoryOverride: string | null, cfg: { minimumScore: number; minimumMargin: number }): Understanding {
  const scores = validateScores(raw.scores ?? raw.category_scores);
  const decision = decideCategory(scores, { ...cfg, override: categoryOverride });
  const understanding: Understanding = {
    category: decision.category,
    subtheme: typeof raw.subtheme === "string" ? raw.subtheme : "",
    primary_argument: typeof raw.primary_argument === "string" ? raw.primary_argument : "",
    daily_life_context: typeof raw.daily_life_context === "string" ? raw.daily_life_context : undefined,
    underlying_assumption: typeof raw.underlying_assumption === "string" ? raw.underlying_assumption : undefined,
    reasoning: strArray(raw.reasoning),
    examples: strArray(raw.examples),
    scripture_references: strArray(raw.scripture_references),
    closing_insight: typeof raw.closing_insight === "string" ? raw.closing_insight : "",
    confidence: typeof raw.confidence === "number" && Number.isFinite(raw.confidence) ? Math.min(1, Math.max(0, raw.confidence)) : 0,
    scores,
    categoryOverride: decision.overridden ? decision.category : null,
  };
  if (!understanding.primary_argument) {
    throw new PodcastError("LLM_RESPONSE_INVALID", "understanding missing primary_argument", JSON.stringify(raw).slice(0, 400));
  }
  void transcript;
  return understanding;
}

export async function understandTranscript(
  transcript: Transcript,
  opts: { llm?: LlmCall; categoryOverride?: string | null; minimumScore?: number; minimumMargin?: number } = {}
): Promise<Understanding> {
  const llm = opts.llm ?? defaultLlm;
  const transcriptText = transcript.segments.map(s => `[${s.id} ${s.start.toFixed(1)}-${s.end.toFixed(1)}] ${s.text}`).join("\n");
  const completion = await llm([
    {
      role: "system",
      content:
        "You analyse a Hindi/Hinglish/English philosophical transcript. Respond with ONLY a JSON object. " +
        "Do not translate the transcript; analyse its argument as spoken. Never invent scripture references or verse numbers.",
    },
    {
      role: "user",
      content:
        `Categories and scope:\n${CATEGORIES.map(c => `- ${c}: ${CATEGORY_SCOPE[c]}`).join("\n")}\n\n` +
        `Transcript (provenance ${transcript.provenance}):\n${transcriptText.slice(0, 60000)}\n\n` +
        `Return JSON: {"category_scores":{${CATEGORIES.map(c => `"${c}":0.0`).join(",")}},"subtheme":"","primary_argument":"",` +
        `"daily_life_context":"","underlying_assumption":"","reasoning":[],"examples":[],"scripture_references":[],"closing_insight":"","confidence":0.0}\n` +
        `Score every category by the PRIMARY ARGUMENT (not keywords). Scores are 0..1.`,
    },
  ]);
  const raw = parseLlmJson(completion.content, "understanding");
  return parseUnderstanding(raw, transcript, opts.categoryOverride ?? null, {
    minimumScore: opts.minimumScore ?? 0.6,
    minimumMargin: opts.minimumMargin ?? 0.12,
  });
}
