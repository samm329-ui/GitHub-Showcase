/**
 * Caption quality (Spec §7.4) + Hinglish language evidence (§7.3).
 * Despite the name this file also holds the chunk-reconciliation helpers
 * used by transcribe.ts (§8.4) — small pure functions, testable offline.
 */
import type { CaptionTrackKind, DetectedLanguage, TranscriptSegment } from "./types.js";

export type Interval = { start: number; end: number };

export function clampIntervals(intervals: Interval[], duration: number): { intervals: Interval[]; invalidCount: number } {
  let invalidCount = 0;
  const out: Interval[] = [];
  for (const iv of intervals) {
    if (!Number.isFinite(iv.start) || !Number.isFinite(iv.end) || iv.end < iv.start) { invalidCount += 1; continue; }
    const s = Math.max(0, iv.start);
    const e = Math.min(duration, iv.end);
    if (e < s) { invalidCount += 1; continue; }
    if (e === s) continue;
    out.push({ start: s, end: e });
  }
  out.sort((a, b) => a.start - b.start);
  return { intervals: out, invalidCount };
}

export function mergeUnion(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
    else out.push({ ...iv });
  }
  return out;
}

export function totalDuration(merged: Interval[]): number {
  return merged.reduce((sum, iv) => sum + (iv.end - iv.start), 0);
}

export function intersectionDuration(a: Interval[], b: Interval[]): number {
  const ma = mergeUnion(a);
  const mb = mergeUnion(b);
  let i = 0, j = 0, total = 0;
  while (i < ma.length && j < mb.length) {
    const s = Math.max(ma[i]!.start, mb[j]!.start);
    const e = Math.min(ma[i]!.end, mb[j]!.end);
    if (e > s) total += e - s;
    if (ma[i]!.end < mb[j]!.end) i += 1; else j += 1;
  }
  return total;
}

export function normalizeTextForCompare(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

export function exactDuplicateRatio(segments: TranscriptSegment[]): number {
  if (segments.length < 2) return 0;
  let dups = 0;
  for (let i = 1; i < segments.length; i += 1) {
    const prev = normalizeTextForCompare(segments[i - 1]!.text);
    const cur = normalizeTextForCompare(segments[i]!.text);
    if (cur && cur === prev) dups += 1;
  }
  return dups / segments.length;
}

// ------------------------------------------------------------ language ID

const HI_WORDS = new Set([
  "hai", "hain", "ka", "ki", "ke", "ko", "se", "mein", "main", "aur", "ya", "nahi", "nahin", "kya", "kyun", "kyunki",
  "yeh", "woh", "ye", "apna", "apni", "tum", "aap", "hum", "mujhe", "tujhe", "hota", "hoti", "hote",
  "tha", "thi", "raha", "rahi", "rahe", "gaya", "gayi", "karke", "hoke", "bhi", "toh", "kab", "jab", "tab",
  "agar", "magar", "lekin", "par", "tak", "baad", "pehle", "abhi", "bahut", "bohot", "kaafi", "bahar", "andar", "upar", "neeche",
  "saath", "bina", "liye", "wala", "wali", "waala", "kuch", "koi", "sab", "sabhi", "har", "ek", "do", "teen",
  "mera", "tera", "uska", "iska", "unka", "hamara", "tumhara", "unhe", "inhe", "mujhko", "tujhko", "chahiye", "sakta", "sakti",
  "kyonki", "kyunki", "isiliye", "matlab", "asli", "sach", "jhooth", "dhyan", "mann", "man", "dil", "zindagi", "jeevan",
]);
const EN_WORDS = new Set([
  "the", "be", "to", "of", "and", "a", "in", "that", "it", "is", "was", "for", "on", "are", "as", "with", "his", "they", "i",
  "at", "be", "this", "have", "from", "or", "one", "had", "by", "word", "but", "not", "what", "all", "were", "we", "when",
  "your", "can", "said", "there", "use", "an", "each", "which", "she", "do", "how", "their", "if", "will", "up", "other",
  "about", "out", "many", "then", "them", "these", "so", "some", "her", "would", "make", "like", "him", "into", "time",
  "has", "look", "two", "more", "write", "go", "see", "number", "no", "way", "could", "people", "my", "than", "first",
  "water", "been", "call", "who", "oil", "its", "now", "find", "long", "down", "day", "did", "get", "come", "made", "may", "part",
]);

const DEVANAGARI = /[\u0900-\u097F]/;

export type LanguageEvidence = {
  hiTokens: number;
  enTokens: number;
  devanagariTokens: number;
  totalTokens: number;
  language: DetectedLanguage;
};

export function classifyTextLanguage(text: string): LanguageEvidence {
  const tokens = text.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  let hi = 0, en = 0, dev = 0;
  for (const tok of tokens) {
    if (DEVANAGARI.test(tok)) { dev += 1; hi += 1; continue; }
    if (HI_WORDS.has(tok)) hi += 1;
    else if (EN_WORDS.has(tok)) en += 1;
  }
  const classified = hi + en;
  let language: DetectedLanguage = "uncertain";
  if (classified > 0) {
    const hiFrac = hi / classified;
    const enFrac = en / classified;
    if (hiFrac >= 0.25 && enFrac >= 0.25) language = "mixed";
    else if (hiFrac >= 0.55) language = "hi";
    else if (enFrac >= 0.55) language = "en";
  }
  return { hiTokens: hi, enTokens: en, devanagariTokens: dev, totalTokens: tokens.length, language };
}

export function aggregateLanguage(segments: TranscriptSegment[]): LanguageEvidence {
  const agg = classifyTextLanguage(segments.map(s => s.text).join(" "));
  return agg;
}

// ------------------------------------------------------------ caption score

export type CaptionScoreInput = {
  segments: TranscriptSegment[];
  durationSeconds: number;
  speechIntervals: Interval[] | null; // null → duration-proxy basis
  vadInvalid?: boolean;
  trackKind?: CaptionTrackKind;
  trackLanguage?: string | null;
  minimumCoverage?: number;
  minimumQuality?: number;
  duplicateRatioLimit?: number;
  minimumWords?: number;
};

export type CaptionScore = {
  qualityScore: number;
  coverage: number | null;
  continuity: number | null;
  openingEnding: number;
  languageMatch: number;
  languageMatchTranslated: number | null;
  sourceLanguageMatch: string;
  nonDuplication: number;
  duplicateRatio: number;
  wordCount: number;
  metricsBasis: "speech" | "duration_proxy";
  speechRuns: number;
  vadInvalid: boolean;
  detectedLanguage: DetectedLanguage;
  suitable: boolean;
  hardFailures: string[];
};

export function scoreCaptions(input: CaptionScoreInput): CaptionScore {
  const duration = Math.max(0, input.durationSeconds);
  const minCoverage = input.minimumCoverage ?? 0.8;
  const minQuality = input.minimumQuality ?? 0.75;
  const dupLimit = input.duplicateRatioLimit ?? 0.3;
  const minWords = input.minimumWords ?? 10;
  const hardFailures: string[] = [];

  const wordCount = input.segments.reduce((n, s) => n + (s.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0);
  if (wordCount < minWords) hardFailures.push(`word_count_${wordCount}_below_${minWords}`);

  const { intervals: clamped, invalidCount } = clampIntervals(input.segments.map(s => ({ start: s.start, end: s.end })), duration);
  const captionUnion = mergeUnion(clamped);

  // VAD validation: invalid if explicitly flagged, any raw speech interval malformed, or speech total > duration+epsilon
  let vadInvalid = Boolean(input.vadInvalid);
  let speech = input.speechIntervals;
  if (speech) {
    const rawBad = speech.some(iv => !Number.isFinite(iv.start) || !Number.isFinite(iv.end) || iv.end < iv.start);
    const { intervals, invalidCount: speechInvalid } = clampIntervals(speech, duration);
    const total = totalDuration(mergeUnion(intervals));
    if (rawBad || speechInvalid > 0 || total > duration + 1e-6) vadInvalid = true;
    speech = intervals;
  }
  const useSpeech = speech !== null && !vadInvalid;
  const metricsBasis: CaptionScore["metricsBasis"] = useSpeech ? "speech" : "duration_proxy";

  let coverage: number | null = null;
  let continuity: number | null = null;
  let speechRuns = 0;
  let openingEnding = 0;
  if (useSpeech) {
    const speechUnion = mergeUnion(speech!);
    const speechTotal = totalDuration(speechUnion);
    // split into runs at silences >= 5s
    const runs: Interval[] = [];
    let cur: Interval | null = null;
    for (const iv of speechUnion) {
      if (!cur) cur = { ...iv };
      else if (iv.start - cur.end >= 5) { runs.push(cur); cur = { ...iv }; }
      else cur.end = Math.max(cur.end, iv.end);
    }
    if (cur) runs.push(cur);
    speechRuns = runs.length;
    if (speechRuns === 0 || speechTotal <= 0) {
      hardFailures.push("zero_speech_runs");
      coverage = null;
      continuity = null;
    } else {
      coverage = Math.min(1, intersectionDuration(captionUnion, speechUnion) / speechTotal);
      let covered = 0;
      for (const run of runs) {
        const runLen = run.end - run.start;
        const inter = intersectionDuration(captionUnion, [run]);
        if (runLen > 0 && inter / runLen >= 0.8) covered += 1;
      }
      continuity = covered / runs.length;
      const span = speechTotal;
      const allowance = Math.max(10, 0.05 * (speechUnion[speechUnion.length - 1]!.end - speechUnion[0]!.start || span));
      openingEnding = endScore(captionUnion, speechUnion[0]!.start, speechUnion[speechUnion.length - 1]!.end, allowance);
      if (coverage < minCoverage) hardFailures.push(`coverage_${coverage.toFixed(3)}_below_${minCoverage}`);
    }
  } else {
    speechRuns = 0;
    if (duration > 0) {
      coverage = totalDuration(captionUnion) / duration;
      continuity = coverage; // proxy: no run structure available — recorded as proxy basis
      const allowance = Math.max(10, 0.05 * duration);
      openingEnding = endScore(captionUnion, 0, duration, allowance);
      if (coverage < minCoverage) hardFailures.push(`coverage_proxy_${coverage.toFixed(3)}_below_${minCoverage}`);
    } else {
      hardFailures.push("zero_duration");
    }
  }

  const ev = aggregateLanguage(input.segments);
  const isTranslated = input.trackKind === "translated";
  let languageMatch = 0;
  let languageMatchTranslated: number | null = null;
  let sourceLanguageMatch = "not_assessed";
  const declared = (input.trackLanguage ?? "").toLowerCase();
  const declaredBase = declared.split("-")[0];
  if (isTranslated) {
    // Internal consistency of the translated text only; NEVER spoken-language evidence.
    languageMatchTranslated = matchForDeclared(ev, declaredBase);
    languageMatch = languageMatchTranslated;
    sourceLanguageMatch = "not_assessed_translated";
  } else {
    languageMatch = matchForDeclared(ev, declaredBase);
    sourceLanguageMatch = ev.language === "uncertain" ? "uncertain" : "assessed";
  }

  const duplicateRatio = exactDuplicateRatio(input.segments);
  if (duplicateRatio > dupLimit) hardFailures.push(`duplicate_ratio_${duplicateRatio.toFixed(3)}_above_${dupLimit}`);
  const nonDuplication = Math.min(1, Math.max(0, 1 - duplicateRatio));

  const qualityScore =
    0.35 * (coverage ?? 0) + 0.2 * (continuity ?? 0) + 0.15 * openingEnding + 0.15 * languageMatch + 0.15 * nonDuplication;
  const suitable = qualityScore >= minQuality && hardFailures.length === 0 && coverage !== null;
  void invalidCount;
  return {
    qualityScore,
    coverage,
    continuity,
    openingEnding,
    languageMatch,
    languageMatchTranslated,
    sourceLanguageMatch,
    nonDuplication,
    duplicateRatio,
    wordCount,
    metricsBasis,
    speechRuns,
    vadInvalid,
    detectedLanguage: ev.language,
    suitable,
    hardFailures,
  };
}

function matchForDeclared(ev: LanguageEvidence, declaredBase: string): number {
  const classified = ev.hiTokens + ev.enTokens;
  if (classified === 0) return 0.5;
  if (ev.language === "mixed") return declaredBase === "hi" || declaredBase === "en" ? 1 : 0.5;
  if (ev.language === "uncertain") return 0.5;
  if (declaredBase === "hi") return ev.hiTokens / classified;
  if (declaredBase === "en") return ev.enTokens / classified;
  return 0.5;
}

function endScore(captionUnion: Interval[], firstStart: number, lastEnd: number, allowance: number): number {
  if (!captionUnion.length) return 0;
  const firstCap = captionUnion[0]!.start;
  const lastCap = captionUnion[captionUnion.length - 1]!.end;
  const openGap = Math.max(0, firstCap - firstStart);
  const endGap = Math.max(0, lastEnd - lastCap);
  const one = (gap: number) => (gap <= allowance ? 1 : Math.max(0, 1 - (gap - allowance) / allowance));
  return (one(openGap) + one(endGap)) / 2;
}

// ------------------------------------------------- chunk reconciliation (§8.4)

export function tokenF1(a: string, b: string): number {
  const ta = normalizeTextForCompare(a).split(" ").filter(Boolean);
  const tb = normalizeTextForCompare(b).split(" ").filter(Boolean);
  if (!ta.length || !tb.length) return 0;
  const counts = new Map<string, number>();
  for (const t of ta) counts.set(t, (counts.get(t) ?? 0) + 1);
  let inter = 0;
  for (const t of tb) {
    const c = counts.get(t) ?? 0;
    if (c > 0) { inter += 1; counts.set(t, c - 1); }
  }
  if (inter === 0) return 0;
  const precision = inter / tb.length;
  const recall = inter / ta.length;
  return (2 * precision * recall) / (precision + recall);
}

export type RawChunkSegment = TranscriptSegment & { chunkIndex: number; chunkStart: number; chunkEnd: number };

/**
 * Overlap reconciliation (Spec §8.4): duplicates iff restored intervals
 * overlap or starts differ <=1.5s AND token F1 >= thresholdLR (default
 * 0.80 candidate). Superset-completion pairs in the intermediate band
 * (0.50–threshold) keep only the less boundary-degraded copy; the rest
 * are kept with diagnostics. Keep copy farthest from its chunk edges.
 */
export function reconcileChunkSegments(
  raw: RawChunkSegment[],
  opts: { f1Threshold?: number; windowSeconds?: number } = {}
): { segments: TranscriptSegment[]; diagnostics: string[] } {
  const f1Threshold = opts.f1Threshold ?? 0.8;
  const windowSeconds = opts.windowSeconds ?? 1.5;
  const diagnostics: string[] = [];
  const edgeDistance = (s: RawChunkSegment) => Math.min(s.start - s.chunkStart, s.chunkEnd - s.end);
  const sorted = [...raw].sort((a, b) => a.start - b.start);
  const kept: RawChunkSegment[] = [];
  for (const seg of sorted) {
    const dupIdx = kept.findIndex(k => {
      const overlap = seg.start < k.end && k.start < seg.end;
      const near = Math.abs(seg.start - k.start) <= windowSeconds;
      if (!overlap && !near) return false;
      const f1 = tokenF1(seg.text, k.text);
      if (f1 >= f1Threshold) return true;
      if (f1 >= 0.5) {
        const a = normalizeTextForCompare(seg.text);
        const b = normalizeTextForCompare(k.text);
        if (a.startsWith(b) || b.startsWith(a) || a.endsWith(b) || b.endsWith(a)) return true;
        diagnostics.push(`intermediate_similarity_kept_both f1=${f1.toFixed(2)} at=${seg.start.toFixed(2)}`);
      }
      return false;
    });
    if (dupIdx >= 0) {
      const existing = kept[dupIdx]!;
      if (edgeDistance(seg) > edgeDistance(existing)) kept[dupIdx] = seg;
      continue;
    }
    kept.push(seg);
  }
  kept.sort((a, b) => a.start - b.start);
  const segments: TranscriptSegment[] = kept.map((s, i) => ({
    id: `seg-${String(i + 1).padStart(4, "0")}`,
    start: round3(s.start),
    end: round3(Math.max(s.end, s.start)),
    text: s.text.trim(),
  })).filter(s => s.text.length > 0);
  // merge any surviving overlaps by clamping previous end
  for (let i = 1; i < segments.length; i += 1) {
    if (segments[i]!.start < segments[i - 1]!.end) segments[i - 1]!.end = segments[i]!.start;
  }
  return { segments: segments.filter(s => s.end > s.start || s.end === s.start), diagnostics };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
