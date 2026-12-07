import { PodcastError } from "./errors.js";

export const CATEGORIES = [
  "advaita",
  "gita",
  "mahabharata",
  "ramayana",
  "kabir",
  "mind",
  "politics",
  "civilization",
  "default",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_SCOPE: Record<Category, string> = {
  advaita: "Advaita, Ashtavakra, consciousness",
  gita: "Bhagavad Gita, karma yoga",
  mahabharata: "Dharma dilemmas, ego, power",
  ramayana: "Duty versus imposed roles",
  kabir: "Ritual, hypocrisy, borrowed belief",
  mind: "Dukh, vasana, anxiety, relationships",
  politics: "Obedience, power, crowd psychology",
  civilization: "Climate, consumption, civilization",
  default: "General philosophical content",
};

export function isCategory(v: string): v is Category {
  return (CATEGORIES as readonly string[]).includes(v);
}

/**
 * Acceptance: top >= minimumScore AND margin >= minimumMargin (spec §4.1).
 * `scores` may be partial; unspecified categories score 0.
 */
export function decideCategory(
  scores: Record<string, number>,
  opts: { minimumScore?: number; minimumMargin?: number; override?: string | null } = {}
): { category: Category; topScore: number; secondScore: number; margin: number; overridden: boolean } {
  const minimumScore = opts.minimumScore ?? 0.6;
  const minimumMargin = opts.minimumMargin ?? 0.12;
  if (opts.override) {
    if (!isCategory(opts.override)) {
      throw new PodcastError("AMBIGUOUS_CATEGORY", `Unknown category override: ${opts.override}`);
    }
    const ranked = rank(scores);
    return { category: opts.override, topScore: ranked[0]?.score ?? 0, secondScore: ranked[1]?.score ?? 0, margin: (ranked[0]?.score ?? 0) - (ranked[1]?.score ?? 0), overridden: true };
  }
  const ranked = rank(scores);
  const top = ranked[0];
  const second = ranked[1] ?? { category: "default" as Category, score: 0 };
  if (!top || top.score < minimumScore || top.score - second.score < minimumMargin) {
    throw new PodcastError(
      "AMBIGUOUS_CATEGORY",
      `Category ambiguous: top=${top?.category ?? "none"} ${top?.score ?? 0} margin=${(top?.score ?? 0) - second.score} (need >=${minimumScore} / >=${minimumMargin})`,
      JSON.stringify(scores)
    );
  }
  return { category: top.category, topScore: top.score, secondScore: second.score, margin: top.score - second.score, overridden: false };
}

function rank(scores: Record<string, number>): Array<{ category: Category; score: number }> {
  return CATEGORIES.map(c => ({ category: c, score: clamp01(scores[c] ?? 0) })).sort((a, b) => b.score - a.score);
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

export function validateScores(scores: unknown): Record<string, number> {
  if (!scores || typeof scores !== "object" || Array.isArray(scores)) {
    throw new PodcastError("LLM_RESPONSE_INVALID", "classification scores missing or not an object");
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(scores as Record<string, unknown>)) {
    if (!isCategory(k)) continue;
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new PodcastError("LLM_RESPONSE_INVALID", `category score for ${k} is not a number`);
    }
    out[k] = clamp01(v);
  }
  if (Object.keys(out).length === 0) {
    throw new PodcastError("LLM_RESPONSE_INVALID", "classification scores contain no known categories");
  }
  return out;
}
