/**
 * Local Faster-Whisper invocation + normalization (Spec §8).
 * Python helper does model work and emits raw chunk segments; TS
 * reconciles overlaps (§8.4), validates and normalizes the transcript.
 */
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolvePython } from "../../python.js";
import { PodcastError } from "./errors.js";
import { reconcileChunkSegments, type RawChunkSegment } from "./caption-quality.js";
import { createHash } from "node:crypto";
import type { TranscriptSegment } from "./types.js";

const execFileAsync = promisify(execFile);

export type TranscribeOptions = {
  model?: string;
  device?: "cuda" | "cpu";
  compute?: string;
  chunkSeconds?: number;
  overlapSeconds?: number;
  vad?: boolean;
  language?: string;
  timeoutMs?: number;
  /** Injectable for tests. */
  execPython?: (pythonCmd: string, args: string[]) => Promise<void>;
};

export async function transcribeAudio(
  wavPath: string,
  workDir: string,
  opts: TranscribeOptions = {}
): Promise<{
  segments: TranscriptSegment[];
  raw: Record<string, unknown>;
  diagnostics: string[];
  sha256: string;
}> {
  await fs.mkdir(workDir, { recursive: true });
  const outPath = path.join(workDir, "whisper-raw.json");
  const spec = resolvePython(["faster_whisper"]);
  const args = [
    path.join(process.cwd(), "tools", "python", "podcast_transcribe.py"),
    "--audio", wavPath,
    "--out", outPath,
    "--model", opts.model ?? "small",
    "--device", opts.device ?? "cuda",
    "--compute", opts.compute ?? "float16",
    "--chunk-seconds", String(opts.chunkSeconds ?? 45),
    "--overlap-seconds", String(opts.overlapSeconds ?? 3),
    ...(opts.vad === false ? ["--no-vad"] : ["--vad"]),
    ...(opts.language ? ["--language", opts.language] : []),
  ];
  // Windows: ctranslate2 needs its bundled cuBLAS/cuDNN DLLs on PATH.
  const sitePackages = path.join(path.dirname(path.dirname(spec.command)), "Lib", "site-packages");
  const dllDirs = [path.join(sitePackages, "torch", "lib"), path.join(sitePackages, "ctranslate2")].filter(d => {
    try { return existsSync(d); } catch { return false; }
  });
  const childEnv: NodeJS.ProcessEnv = dllDirs.length
    ? { ...process.env, PATH: [...dllDirs, process.env.PATH ?? ""].join(path.delimiter) }
    : process.env;
  try {
    if (opts.execPython) await opts.execPython(spec.command, args);
    else await execFileAsync(spec.command, args, { timeout: opts.timeoutMs ?? 1_800_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: childEnv });
  } catch (e) {
    throw new PodcastError("TRANSCRIPTION_FAILED", `faster-whisper helper failed: ${e instanceof Error ? e.message : String(e)}`, String((e as { stderr?: string })?.stderr ?? "").slice(0, 800));
  }
  let rawText: string;
  try {
    rawText = await fs.readFile(outPath, "utf8");
  } catch {
    throw new PodcastError("TRANSCRIPTION_FAILED", "transcription helper produced no output JSON");
  }
  const raw = JSON.parse(rawText) as Record<string, unknown>;
  const rawSegs = (Array.isArray(raw.segments) ? raw.segments : []) as Array<Record<string, unknown>>;
  const chunked: RawChunkSegment[] = rawSegs.map(s => ({
    id: "",
    start: Number(s.start ?? 0),
    end: Number(s.end ?? 0),
    text: String(s.text ?? ""),
    chunkIndex: Number(s.chunkIndex ?? 0),
    chunkStart: Number(s.chunkStart ?? 0),
    chunkEnd: Number(s.chunkEnd ?? Number(s.end ?? 0)),
  }));
  const { segments, diagnostics } = reconcileChunkSegments(chunked);
  const validated = validateTranscriptSegments(segments);
  const sha256 = createHash("sha256").update(JSON.stringify(validated)).digest("hex");
  return { segments: validated, raw, diagnostics, sha256 };
}

export function validateTranscriptSegments(segments: TranscriptSegment[]): TranscriptSegment[] {
  const problems: string[] = [];
  let prevEnd = -Infinity;
  segments.forEach((s, i) => {
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end < s.start) problems.push(`segment ${i} bad timestamps`);
    if (s.start < prevEnd) problems.push(`segment ${i} starts before previous segment ends`);
    prevEnd = Math.max(prevEnd, s.end);
    if (!s.text.trim()) problems.push(`segment ${i} empty text`);
  });
  if (problems.length) {
    throw new PodcastError("TRANSCRIPTION_FAILED", `transcript invalid: ${problems.slice(0, 5).join("; ")}`, problems.join("; "));
  }
  return segments;
}

/** Normalization may correct formatting/glossary only — never translate or rewrite (Spec §8.3). */
export function normalizeTranscriptText(text: string, glossary: Record<string, string> = {}): string {
  let out = text.replace(/\s+/g, " ").trim();
  for (const [wrong, right] of Object.entries(glossary)) {
    out = out.split(wrong).join(right);
  }
  return out;
}
