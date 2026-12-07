import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  CHATTERBOX,
  TTS_LANG,
  TTS_MAX_RETRIES,
  TTS_PAUSE_BETWEEN_SEGMENTS_MS,
  TTS_SPEED,
  TTS_VOICE,
} from "./config.js";
import type { AudioChunk, AudioMeasurement, NarrationSegment } from "./types.js";
import { prepareTtsText } from "./tts-text.js";
import { resolvePython as resolvePythonSpec } from "./python.js";
import { formatDuration, startHeartbeat, waitWithCountdown } from "./wait.js";

const execFileAsync = promisify(execFile);

type RunOptions = {
  input?: string;
  timeout?: number;
  maxBuffer?: number;
  env?: NodeJS.ProcessEnv;
};

/**
 * Keep both ends of a failed child process' output. Python tracebacks are
 * chained ("During handling of the above exception..."), so the first block
 * can be a misleading cache KeyError while the real cause is in the tail.
 */
function describeProcessError(
  command: string,
  code: string | number | undefined,
  output: string
): string {
  const text = String(output);
  const half = 3000;
  const shown =
    text.length <= half * 2
      ? text
      : `${text.slice(0, half)}\n... [${text.length - half * 2} chars omitted] ...\n${text.slice(-half)}`;
  return `${command} exited with code ${code ?? "?"}: ${shown}`;
}

/** `execFile` with an explicit signature; the promisified overloads are ambiguous. */
function run(
  command: string,
  args: string[],
  options: RunOptions = {}
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      {
        encoding: "utf8",
        maxBuffer: options.maxBuffer ?? 20 * 1024 * 1024,
        timeout: options.timeout,
        windowsHide: true,
        env: options.env,
      },
      (error, stdout, stderr) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException & { code?: number | string }).code;
          reject(
            new Error(
              describeProcessError(command, code, stderr || error.message)
            )
          );
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      }
    );
    if (options.input !== undefined) {
      child.stdin?.end(options.input);
    }
  });
}

export type TtsPaths = {
  /** Python wrapper that owns model loading and synthesis. */
  script: string;
  /** Local Hugging Face snapshot dir; empty means use the HF cache/download. */
  modelDir: string;
  /** `auto` | `cuda` | `cpu` | `mps`. */
  device: string;
  /** Optional >5s WAV that carries the reference voice/emotion. */
  reference: string;
};

export function ttsPaths(): TtsPaths {
  const root = process.cwd();
  return {
    script: path.join(root, "tools", "python", "chatterbox-tts.py"),
    modelDir: CHATTERBOX.modelDir ? path.resolve(CHATTERBOX.modelDir) : "",
    device: CHATTERBOX.device,
    reference: CHATTERBOX.reference ? path.resolve(CHATTERBOX.reference) : "",
  };
}

/** @deprecated Use `ttsPaths()`. Kept so older integrations still resolve. */
export const kokoroPaths = ttsPaths;
export type KokoroPaths = TtsPaths;

export class TtsError extends Error {
  constructor(message: string, readonly stage = "tts") {
    super(message);
    this.name = "TtsError";
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* ffprobe                                                             */
/* ------------------------------------------------------------------ */

export async function probeAudio(file: string): Promise<AudioMeasurement> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error",
    "-show_entries", "stream=sample_rate,channels,codec_name",
    "-show_entries", "format=duration",
    "-of", "json",
    file,
  ]);
  const info = JSON.parse(stdout) as {
    streams?: { sample_rate?: string; channels?: number; codec_name?: string }[];
    format?: { duration?: string };
  };
  const stream = info.streams?.[0];
  if (!stream?.sample_rate) {
    throw new TtsError(`ffprobe could not read an audio stream from ${file}`);
  }
  return {
    file,
    durationMs: Math.round(Number(info.format?.duration ?? 0) * 1000),
    sampleRate: Number(stream.sample_rate),
    channels: stream.channels ?? 1,
  };
}

/* ------------------------------------------------------------------ */
/* Python resolution                                                   */
/* ------------------------------------------------------------------ */

export async function resolvePython(): Promise<string> {
  try {
    return resolvePythonSpec(["torch", "chatterbox", "soundfile", "numpy"]).command;
  } catch (error) {
    throw new TtsError((error as Error).message);
  }
}

export async function assertTtsAvailable(): Promise<TtsPaths> {
  const paths = ttsPaths();
  if (!(await exists(paths.script))) {
    throw new TtsError(`Chatterbox wrapper script is missing: ${paths.script}`);
  }
  if (paths.modelDir && !(await exists(paths.modelDir))) {
    throw new TtsError(`CHATTERBOX_MODEL_DIR does not exist: ${paths.modelDir}`);
  }
  if (paths.reference && !(await exists(paths.reference))) {
    throw new TtsError(`CHATTERBOX_REFERENCE does not exist: ${paths.reference}`);
  }
  await resolvePython();
  return paths;
}

/** @deprecated Use `assertTtsAvailable()`. */
export const assertKokoroAvailable = assertTtsAvailable;

/* ------------------------------------------------------------------ */
/* Synthesis                                                           */
/* ------------------------------------------------------------------ */

export type SynthesizeOptions = {
  voice?: string;
  speed?: number;
  lang?: string;
  /**
   * Per-run TTS seed. The pipeline derives it from the runId, so the same
   * run re-synthesizes identically (resume-safe) while different videos get
   * naturally different deliveries from the same voice. `CHATTERBOX_SEED`
   * in the environment pins it for listening tests; otherwise a fresh
   * process-derived seed is used.
   */
  seed?: number;
  /**
   * Optional progress reporter. Fired once per completed chunk with
   * (chunksDone, chunksTotal, segmentId). Additive: callers that do not pass it
   * see exactly the same behavior as before.
   */
  onProgress?: (completed: number, total: number, segmentId: string) => void;
};

export type SynthesizedChunk = AudioChunk & {
  /** True when the model reported real phoneme timings. */
  hasPhonemeTimings: boolean;
};

type TtsContext = {
  paths: TtsPaths;
  python: string;
  voice: string;
  speed: number;
  lang: string;
  seed: number;
};

/** Deterministic FNV-1a seed from a run id, in torch's comfortable range. */
export function seedFromRunId(runId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < runId.length; i += 1) {
    hash ^= runId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 1_000_000_000;
}

/**
 * Windows consoles inherit a legacy OEM code page, and Chatterbox tokenizes
 * arbitrary narration text. Force UTF-8 for every Python stream and keep the
 * Hugging Face progress bars off stderr.
 */
const TTS_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  PYTHONUTF8: "1",
  PYTHONIOENCODING: "utf-8:replace",
  HF_HUB_DISABLE_PROGRESS_BARS: "1",
  TOKENIZERS_PARALLELISM: "false",
};

/** Resolve the interpreter and validate every input shared by all chunks. */
async function ttsContext(options: SynthesizeOptions = {}): Promise<TtsContext> {
  const paths = await assertTtsAvailable();
  const python = await resolvePython();
  const voice = options.voice ?? TTS_VOICE;
  const speed = options.speed ?? TTS_SPEED;
  const lang = options.lang ?? TTS_LANG;
  const seed =
    options.seed ??
    (process.env.CHATTERBOX_SEED !== undefined
      ? CHATTERBOX.seed
      : seedFromRunId(`${process.pid}-${Date.now()}`));

  // A path-like voice is a reference clip, not a Kokoro-style voice id. Never
  // silently degrade to the built-in voice when the chosen character voice is
  // missing — that is a visible change in the narrator.
  if (voice !== "builtin" && /[\\/]|\.wav$/i.test(voice) && !(await exists(path.resolve(voice)))) {
    throw new TtsError(
      `Reference voice clip was not found: ${voice}. ` +
        "Set CHATTERBOX_VOICE to a >5s WAV or to \"builtin\"."
    );
  }
  return { paths, python, voice, speed, lang, seed };
}

function ttsArgs(ctx: TtsContext): string[] {
  return [
    ctx.paths.script,
    "--model-dir", ctx.paths.modelDir,
    "--device", ctx.paths.device,
    "--reference", ctx.paths.reference,
    "--voice", ctx.voice,
    "--speed", String(ctx.speed),
    "--lang", ctx.lang,
    "--temperature", String(CHATTERBOX.temperature),
    "--top-p", String(CHATTERBOX.topP),
    "--repetition-penalty", String(CHATTERBOX.repetitionPenalty),
    "--seed", String(ctx.seed),
  ];
}

/** Measure a written chunk and fold in the optional metadata sidecar. */
async function readChunk(
  outputWav: string,
  speechText: string
): Promise<SynthesizedChunk | null> {
  if (!(await exists(outputWav))) return null;
  let measured: AudioMeasurement;
  try {
    measured = await probeAudio(outputWav);
  } catch {
    // A partial or zero-length file from a crashed process is not a chunk.
    return null;
  }
  let phonemeTimings = 0;
  try {
    phonemeTimings = Number(
      JSON.parse(await fs.readFile(`${outputWav}.json`, "utf8")).phonemeTimings ?? 0
    );
  } catch {
    phonemeTimings = 0;
  }
  await fs.rm(`${outputWav}.json`, { force: true });
  return {
    index: -1,
    segmentId: "",
    file: outputWav,
    text: speechText,
    durationMs: measured.durationMs,
    sampleRate: measured.sampleRate,
    channels: measured.channels,
    startMs: 0,
    endMs: measured.durationMs,
    hasPhonemeTimings: phonemeTimings > 0,
  };
}

/**
 * Synthesize a whole narration in one Python process.
 *
 * Loading Chatterbox-Turbo costs far more than generating a line: one process
 * per segment spent ~60s loading ~3 GB of weights six times. A manifest lets
 * the wrapper load once and synthesize every item. It still emits per-segment
 * audio, so the timeline and captions are identical.
 */
function runBatch(
  ctx: TtsContext,
  manifestPath: string,
  expected: number,
  onItem: (completed: number) => void,
  timeoutMs: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let completed = 0;
    const child = spawn(ctx.python, [...ttsArgs(ctx), "--manifest", manifestPath], {
      windowsHide: true,
      env: TTS_ENV,
    });
    let stderr = "";
    let stdoutBuffer = "";

    // Model loading and synthesis print nothing for minutes at a time. A live
    // elapsed line keeps the terminal honest about what is happening and how
    // far the batch has got; on a non-TTY it degrades to a line per 30s.
    const stopHeartbeat = startHeartbeat({
      label: () =>
        `tts: ${formatDuration(Date.now() - started)} elapsed - ` +
        `${Math.min(completed, expected)}/${expected} chunks`,
    });
    const report = (done: number) => {
      completed = done;
      onItem(done);
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split("\n");
      stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const match = /^PROGRESS (\d+) (\d+)$/.exec(line.trim());
        if (match) report(Number(match[1]));
      }
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-20_000);
    });
    child.on("error", (error: Error) => {
      stopHeartbeat();
      reject(error);
    });

    const timer = setTimeout(() => {
      child.kill();
      stopHeartbeat();
      reject(new TtsError(`Batch synthesis timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);

    child.on("close", code => {
      clearTimeout(timer);
      stopHeartbeat();
      if (code === 0) {
        // The wrapper prints one progress line per item; trust the files on
        // disk over the counter so a missing last line cannot mislead us.
        for (let done = 1; done <= expected; done += 1) report(done);
        resolve();
        return;
      }
      reject(new TtsError(describeProcessError(ctx.python, code ?? undefined, stderr)));
    });

    child.stdin?.end();
  });
}

/**
 * Synthesize one chunk. Retries a small number of times; a failing chunk never
 * discards the chunks that already succeeded.
 */
export async function synthesizeChunk(
  text: string,
  outputWav: string,
  options: SynthesizeOptions = {}
): Promise<SynthesizedChunk> {
  const ctx = await ttsContext(options);

  // Speech-only normalisation. Captions are built from `captionText` elsewhere
  // and never pass through this path.
  const speechText = prepareTtsText(text);
  if (!speechText.trim()) {
    throw new TtsError("Narration segment was empty after speech normalisation.");
  }

  await fs.mkdir(path.dirname(outputWav), { recursive: true });
  const metadataPath = `${outputWav}.json`;

  let lastError: unknown;
  for (let attempt = 0; attempt <= TTS_MAX_RETRIES; attempt += 1) {
    try {
      await run(
        ctx.python,
        [...ttsArgs(ctx), "--output", outputWav, "--metadata", metadataPath],
        {
          input: `${speechText}\n`,
          timeout: 300000,
          env: TTS_ENV,
        }
      );
      const chunk = await readChunk(outputWav, speechText);
      if (!chunk) throw new TtsError(`Chatterbox-Turbo wrote no readable audio to ${outputWav}`);
      return chunk;
    } catch (error) {
      lastError = error;
      await fs.rm(outputWav, { force: true });
    }
  }
  const detail =
    lastError instanceof Error ? lastError.message : String(lastError);
  throw new TtsError(`Chatterbox-Turbo failed after ${TTS_MAX_RETRIES + 1} attempts: ${detail}`);
}

/** Minimal silence, used to join chunks without a hard click. */
async function silenceWav(ms: number, sampleRate: number, target: string): Promise<void> {
  const samples = Math.max(1, Math.round((ms / 1000) * sampleRate));
  const buffer = Buffer.alloc(samples * 2);
  const { spawn } = await import("node:child_process");
  await new Promise<void>((resolve, reject) => {
    const child = spawn("ffmpeg", [
      "-y",
      "-f", "lavfi",
      "-i", `anullsrc=r=${sampleRate}:cl=mono`,
      "-t", String(ms / 1000),
      "-c:a", "pcm_s16le",
      target,
    ], { windowsHide: true });
    child.on("error", reject);
    child.on("close", code => (code === 0 ? resolve() : reject(new Error(`ffmpeg silence exit ${code}`))));
  });
  void buffer;
}

/**
 * The single inter-chunk pause schedule, shared by the audio concatenation
 * (`concatChunks`) and the visual timeline (`toTimedChunks`) so the two can
 * never diverge. `schedule[i]` is the silence inserted *before* chunk `i`:
 * the previous segment's `pauseAfterMs` when it declared one, the configured
 * fallback otherwise, and nothing before the first chunk.
 */
export function pauseSchedule(
  chunkCount: number,
  segments: NarrationSegment[] | undefined,
  fallbackMs: number
): number[] {
  const schedule: number[] = [0];
  for (let index = 1; index < chunkCount; index += 1) {
    schedule.push(segments?.[index - 1]?.pauseAfterMs ?? fallbackMs);
  }
  return schedule;
}

/**
 * Concatenate measured chunks with the intentional per-segment pauses.
 * `segments` supplies the phrase-level schedule; without it the fallback
 * pause applies between every pair. No silence is appended after the last
 * chunk. Returns the merged file plus its measured properties.
 */
export async function concatChunks(
  chunks: SynthesizedChunk[],
  outputWav: string,
  pauseMs: number = TTS_PAUSE_BETWEEN_SEGMENTS_MS,
  segments?: NarrationSegment[]
): Promise<AudioMeasurement> {
  if (chunks.length === 0) throw new TtsError("No audio chunks were produced.");
  if (chunks.length === 1) {
    await fs.copyFile(chunks[0].file, outputWav);
    return probeAudio(outputWav);
  }

  const sampleRate = chunks[0].sampleRate;
  if (chunks.some(chunk => chunk.sampleRate !== sampleRate)) {
    throw new TtsError("Chatterbox-Turbo returned chunks with mismatched sample rates.");
  }

  const schedule = pauseSchedule(chunks.length, segments, pauseMs);
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "showcase-join-"));
  const listFile = path.join(scratch, "concat.txt");
  try {
    const lines: string[] = [];
    for (const [index, chunk] of chunks.entries()) {
      const gap = schedule[index];
      if (index > 0 && gap > 0) {
        const gapFile = path.join(scratch, `gap-${index}.wav`);
        await silenceWav(gap, sampleRate, gapFile);
        lines.push(`file '${gapFile.replace(/\\/g, "/")}'`);
      }
      lines.push(`file '${chunk.file.replace(/\\/g, "/")}'`);
    }
    await fs.writeFile(listFile, `${lines.join("\n")}\n`, "utf8");
    await run("ffmpeg", [
      "-y", "-f", "concat", "-safe", "0", "-i", listFile,
      "-c:a", "pcm_s16le", outputWav,
    ]);
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
  return probeAudio(outputWav);
}

/* ------------------------------------------------------------------ */
/* Narration -> chunks                                                 */
/* ------------------------------------------------------------------ */

/**
 * Synthesize the whole narration. Every segment still gets its own WAV - the
 * timeline, captions and pauses are unchanged - but one Python process loads
 * the model once for all of them. A batch that dies is retried as a batch
 * (skipping segments already written), and only as a last resort are the
 * remaining lines synthesized one process at a time.
 */
export async function synthesizeSegments(
  segments: NarrationSegment[],
  audioDir: string,
  options: SynthesizeOptions = {}
): Promise<SynthesizedChunk[]> {
  await fs.mkdir(audioDir, { recursive: true });

  const prepared = segments.map((segment, index) => {
    const speechText = prepareTtsText(segment.spokenText);
    if (!speechText.trim()) {
      throw new TtsError(
        `Narration segment ${segment.id || index + 1} was empty after speech normalisation.`
      );
    }
    return {
      index,
      segment,
      speechText,
      file: path.join(audioDir, `segment-${String(index + 1).padStart(3, "0")}.wav`),
    };
  });
  if (prepared.length === 0) return [];

  const total = prepared.length;
  let reported = 0;
  const reportUpTo = (completed: number) => {
    if (completed <= reported) return;
    reported = Math.min(completed, total);
    try {
      options.onProgress?.(
        reported,
        total,
        prepared[reported - 1]?.segment.id ?? `seg-${reported}`
      );
    } catch {
      /* a failing reporter must never break narration */
    }
  };

  if (total === 1) {
    const only = prepared[0];
    const chunk = await synthesizeChunk(only.segment.spokenText, only.file, options);
    reportUpTo(1);
    return [{ ...chunk, index: 0, segmentId: only.segment.id }];
  }

  const ctx = await ttsContext(options);
  const manifestPath = path.join(audioDir, ".tts-batch.json");
  const isComplete = async (file: string) =>
    (await exists(file)) && (await exists(`${file}.json`));
  const pending = async () => {
    const missing: typeof prepared = [];
    for (const item of prepared) {
      if (!(await isComplete(item.file))) missing.push(item);
    }
    return missing;
  };

  // A batch usually fails while loading the 3 GB checkpoint, which is a
  // transient memory-tight condition. Retrying the *batch* costs one model
  // load; falling back to one process per segment would pay that load for
  // every remaining line on the slowest possible path. Only after the batch
  // has failed repeatedly do we isolate lines individually.
  const BATCH_ATTEMPTS = 4;
  for (let attempt = 1; attempt <= BATCH_ATTEMPTS; attempt += 1) {
    const missing = await pending();
    if (missing.length === 0) break;
    await fs.writeFile(
      manifestPath,
      JSON.stringify(
        {
          items: missing.map(item => ({
            text: item.speechText,
            output: item.file,
            metadata: `${item.file}.json`,
          })),
        },
        null,
        2
      ),
      "utf8"
    );
    try {
      await runBatch(
        ctx,
        manifestPath,
        missing.length,
        completed =>
          // Progress counts the current manifest, which starts at the first
          // unfinished item; translate back to the narration's absolute index.
          reportUpTo(missing[Math.min(completed, missing.length) - 1].index + 1),
        300_000 + missing.length * 180_000
      );
      break;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const firstLine = detail.split("\n")[0];
      if (attempt === BATCH_ATTEMPTS) {
        console.error(
          `  batch synthesis failed after ${attempt} attempts; retrying per segment: ${firstLine}`
        );
      } else {
        // A model load can be refused once while the machine is busy and then
        // succeed moments later. Retry quietly with a little backoff; the
        // operator does not need a stack trace, just a finished video.
        console.error(
          `  voice engine did not start; retrying automatically (${attempt + 1}/${BATCH_ATTEMPTS})`
        );
        await waitWithCountdown(5000 * attempt, {
          label: `voice engine did not start - retry ${attempt + 1}/${BATCH_ATTEMPTS}`,
          log: line => console.error(line),
        });
      }
    }
  }
  await fs.rm(manifestPath, { force: true });

  const chunks: SynthesizedChunk[] = [];
  let ready = 0;
  for (const item of prepared) {
    // The sidecar is written after the WAV, so its presence proves the audio
    // is complete; a file left by a crashed process is regenerated instead.
    const measured = (await isComplete(item.file))
      ? await readChunk(item.file, item.speechText)
      : null;
    if (measured) {
      chunks.push({ ...measured, index: item.index, segmentId: item.segment.id });
      ready += 1;
    } else {
      const chunk = await synthesizeChunk(item.segment.spokenText, item.file, options);
      chunks.push({ ...chunk, index: item.index, segmentId: item.segment.id });
      ready += 1;
    }
    reportUpTo(ready);
  }
  return chunks;
}

/**
 * Turn measured chunks into absolute timeline intervals using the *same*
 * pause schedule `concatChunks` writes into the audio: each segment's
 * `pauseAfterMs`, the fallback between segments that declare none, and no
 * trailing silence after the final chunk.
 */
export function toTimedChunks(
  chunks: SynthesizedChunk[],
  segments: NarrationSegment[],
  pauseMs: number = TTS_PAUSE_BETWEEN_SEGMENTS_MS
): AudioChunk[] {
  const schedule = pauseSchedule(chunks.length, segments, pauseMs);
  let cursor = 0;
  return chunks.map((chunk, index) => {
    const startMs = cursor + schedule[index];
    const endMs = startMs + chunk.durationMs;
    cursor = endMs;
    return {
      index,
      segmentId: chunk.segmentId || segments[index]?.id || `seg-${index}`,
      file: chunk.file,
      text: chunk.text,
      durationMs: chunk.durationMs,
      sampleRate: chunk.sampleRate,
      channels: chunk.channels,
      startMs,
      endMs,
    };
  });
}

/** Legacy single-shot API, kept so existing callers still work. */
export async function makeVoice(
  text: string,
  outputWav: string,
  options: SynthesizeOptions = {}
): Promise<void> {
  await synthesizeChunk(text, outputWav, options);
}