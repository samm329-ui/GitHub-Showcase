/**
 * Podcast voice adapter (Spec §11): thin layer over the existing
 * Chatterbox batch TTS. Existing voice.ts/tts-text.ts are untouched.
 * NarrationSegment.purpose maps onto existing values (open decision
 * resolved: no change to src/types.ts exhaustive switches).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { concatChunks, probeAudio, seedFromRunId, synthesizeSegments } from "../../voice.js";
import { measureLoudness } from "../../qa.js";
import { PodcastError } from "./errors.js";
import { beatSplit } from "./script.js";
import type { ScriptResult } from "./types.js";
import type { NarrationSegment, SegmentPurpose } from "../../types.js";

const execFileAsync = promisify(execFile);

const PURPOSE_BY_CLAIM: Record<string, SegmentPurpose> = {
  argument: "explain",
  example: "benefit",
  scripture: "explain",
  conclusion: "caveat",
};

export function scriptToNarrationSegments(script: ScriptResult): NarrationSegment[] {
  const beats = beatSplit(script.script);
  const claimByText = new Map(script.claims.map(c => [c.text, c]));
  return beats.map((text, i) => {
    // nearest claim whose text is contained in / contains this beat
    const claim = script.claims.find(c => text.includes(c.text) || c.text.includes(text)) ?? [...claimByText.values()][i];
    return {
      id: `pod-${String(i + 1).padStart(3, "0")}`,
      purpose: PURPOSE_BY_CLAIM[claim?.type ?? "argument"] ?? "explain",
      spokenText: text,
      captionText: text,
      factIds: claim?.segmentIds ?? [],
    };
  });
}

export type VoiceDeps = {
  synthesize?: typeof synthesizeSegments;
  concat?: typeof concatChunks;
  probe?: typeof probeAudio;
  measure?: typeof measureLoudness;
  execFfmpeg?: (args: string[]) => Promise<void>;
};

export async function synthesizeNarration(
  script: ScriptResult,
  outDir: string,
  opts: { voiceProfileId: string; referencePath?: string | null; runId: string; deps?: VoiceDeps } 
): Promise<{ audioPath: string; durationSeconds: number; chunks: number; segments: NarrationSegment[] }> {
  const deps = opts.deps ?? {};
  const synthesize = deps.synthesize ?? synthesizeSegments;
  const segments = scriptToNarrationSegments(script);
  if (!segments.length) throw new PodcastError("TTS_FAILED", "script produced no narration segments");
  await fs.mkdir(outDir, { recursive: true });
  let chunks;
  try {
    chunks = await synthesize(segments, outDir, {
      voice: opts.voiceProfileId,
      seed: seedFromRunId(opts.runId),
    });
  } catch (e) {
    throw new PodcastError("TTS_FAILED", `Chatterbox synthesis failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!chunks.length) throw new PodcastError("TTS_FAILED", "Chatterbox produced no audio chunks");
  const audioPath = path.join(outDir, "narration.wav");
  const concat = deps.concat ?? concatChunks;
  await concat(chunks, audioPath);
  const probe = deps.probe ?? probeAudio;
  const measured = await probe(audioPath);
  return {
    audioPath,
    durationSeconds: measured.durationMs / 1000,
    chunks: chunks.length,
    segments,
  };
}

/** Single-pass loudnorm mastering to the podcast targets (−14 LUFS / ≤−1 dBTP). */
export async function masterAudio(inputWav: string, outputWav: string, deps: VoiceDeps = {}): Promise<void> {
  const run = deps.execFfmpeg ?? (async (args: string[]) => { await execFileAsync("ffmpeg", args, { timeout: 300_000, windowsHide: true }); });
  await run([
    "-y", "-i", inputWav,
    "-af", "loudnorm=I=-14:TP=-1:LRA=11",
    "-ar", "48000", "-ac", "1",
    outputWav,
  ]);
}

export async function measureMixedLoudness(file: string, deps: VoiceDeps = {}): Promise<{ integrated: number; truePeak: number } | null> {
  return (deps.measure ?? measureLoudness)(file);
}

/** Candidate variations for the Phase 4 operator audition. B is FFmpeg post-processing only. */
export async function makeWarmEq(input: string, output: string, execFfmpeg?: (args: string[]) => Promise<void>): Promise<void> {
  const run = execFfmpeg ?? (async (args: string[]) => { await execFileAsync("ffmpeg", args, { timeout: 300_000, windowsHide: true }); });
  await run(["-y", "-i", input, "-af", "equalizer=f=200:width_type=o:width=1:g=2,equalizer=f=3000:width_type=o:width=1:g=1", output]);
}

export async function makePitchTempo(input: string, output: string, factor: number, execFfmpeg?: (args: string[]) => Promise<void>): Promise<void> {
  const run = execFfmpeg ?? (async (args: string[]) => { await execFileAsync("ffmpeg", args, { timeout: 300_000, windowsHide: true }); });
  // atempo lurches for extreme factors; keep sane range and let operator listening reject artefacts.
  const tempo = Math.min(2, Math.max(0.5, factor));
  await run(["-y", "-i", input, "-af", `atempo=${tempo}`, output]);
}
