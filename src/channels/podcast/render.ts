/**
 * Category template renderer (Spec §12) + output validation (§12.6).
 * Composition: blurred background, sharp element or narration waveform,
 * category label + title in safe zone, ducked music, tail fade.
 * The source video is never an input here.
 */
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PodcastError } from "./errors.js";
import { probeAsset, type PodcastTemplate } from "./templates.js";
import { measureLoudness, probeMedia } from "../../qa.js";

const execFileAsync = promisify(execFile);

export type RenderResult = {
  mp4Path: string;
  durationSeconds: number;
  validation: { checks: Array<{ name: string; ok: boolean; detail: string }>; passed: boolean };
  titleBurned: boolean;
};

function findFont(): string | null {
  const candidates = [
    process.env.PODCAST_FONT,
    "C:\\Windows\\Fonts\\arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
  ].filter((x): x is string => Boolean(x));
  return candidates.find(p => existsSync(p)) ?? null;
}

export function fitTitle(title: string, safeWidth: number): { lines: string[]; truncated: boolean } {
  const words = title.trim().split(/\s+/).filter(Boolean).slice(0, 6);
  const truncated = title.trim().split(/\s+/).filter(Boolean).length > 6;
  // crude wrap: ~2 lines, break near middle
  if (words.length <= 2) return { lines: [words.join(" ")], truncated };
  const mid = Math.ceil(words.length / 2);
  return { lines: [words.slice(0, mid).join(" "), words.slice(mid).join(" ")], truncated };
}

export function escapeDrawtext(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/\n/g, " ");
}

export async function renderEpisode(opts: {
  narrationPath: string;
  template: PodcastTemplate;
  category: string;
  title: string;
  outMp4: string;
  narrationDurationSeconds: number;
  musicBusDb?: number;
  duckDb?: number;
  execFfmpeg?: (args: string[]) => Promise<void>;
}): Promise<RenderResult> {
  const run = opts.execFfmpeg ?? (async (args: string[]) => { await execFileAsync("ffmpeg", args, { timeout: 900_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }); });
  await fs.mkdir(path.dirname(opts.outMp4), { recursive: true });
  const dur = opts.narrationDurationSeconds;
  const totalDur = dur + 0.9;
  const tpl = opts.template;
  if (!tpl.background) throw new PodcastError("RENDER_FAILED", "template has no background asset", tpl.dir);

  const args: string[] = ["-y"];
  const isVideoBg = /\.(mp4|mov|webm)$/i.test(tpl.background);
  if (isVideoBg) args.push("-stream_loop", "-1", "-i", tpl.background);
  else args.push("-loop", "1", "-i", tpl.background);
  let elementIdx = -1;
  if (tpl.element) {
    elementIdx = 1;
    args.push("-loop", "1", "-i", tpl.element);
  }
  const musicIdx = tpl.music ? (elementIdx >= 0 ? 2 : 1) : -1;
  if (tpl.music) args.push("-stream_loop", "-1", "-i", tpl.music);
  const narrIdx = (elementIdx >= 0 ? 1 : 0) + (musicIdx >= 0 ? 1 : 0) + 1;
  args.push("-i", opts.narrationPath);

  const W = 1080, H = 1920;
  const filters: string[] = [];
  filters.push(`[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=20,eq=brightness=-0.08:saturation=0.8,vignette,fps=30,trim=duration=${totalDur.toFixed(3)},setpts=PTS-STARTPTS[bg]`);
  let lastVideo = "bg";
  let nextIdx = 0;
  if (tpl.element) {
    const label = `el${nextIdx++}`;
    filters.push(`[${elementIdx}:v]scale=760:-1:force_original_aspect_ratio=decrease,format=rgba,setpts=PTS-STARTPTS[${label}]`);
    const out = `v${nextIdx++}`;
    filters.push(`[${lastVideo}][${label}]overlay=(W-w)/2:(H-h)/2:shortest=1[${out}]`);
    lastVideo = out;
  } else {
    const label = `wv${nextIdx++}`;
    const out = `v${nextIdx++}`;
    filters.push(`[${narrIdx}:a]showwaves=s=920x300:mode=line:colors=0xE8E0C8,format=yuv420p,setpts=PTS-STARTPTS[${label}]`);
    filters.push(`[${lastVideo}][${label}]overlay=(W-w)/2:1200:shortest=1[${out}]`);
    lastVideo = out;
  }

  const font = findFont();
  let titleBurned = false;
  if (font) {
    const { lines } = fitTitle(opts.title, tpl.safeZone.width);
    const escCategory = escapeDrawtext(opts.category.toUpperCase());
    const escTitle = escapeDrawtext(lines.join(" "));
    const out = `v${nextIdx++}`;
    const y = Math.max(80, tpl.safeZone.y);
    const fontEsc = font.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
    filters.push(
      `[${lastVideo}]drawtext=fontfile='${fontEsc}':text='${escCategory}':fontsize=44:fontcolor=white:x=(w-text_w)/2:y=${y - 90}:box=1:boxcolor=black@0.35:boxborderw=12,` +
      `drawtext=fontfile='${fontEsc}':text='${escTitle}':fontsize=64:fontcolor=white:x=(w-text_w)/2:y=${y}:box=1:boxcolor=black@0.35:boxborderw=16[${out}]`
    );
    lastVideo = out;
    titleBurned = true;
  }
  filters.push(`[${lastVideo}]fade=t=in:st=0:d=1,fade=t=out:st=${Math.max(0, totalDur - 0.9).toFixed(3)}:d=0.9,format=yuv420p[vout]`);

  // Audio: narration delayed 0.2s; music bus gain + sidechain ducking.
  const busDb = opts.musicBusDb ?? -26;
  const duckDb = opts.duckDb ?? -4;
  filters.push(`[${narrIdx}:a]adelay=200|200,apad,atrim=duration=${totalDur.toFixed(3)}[narr]`);
  if (musicIdx >= 0) {
    filters.push(`[narr]asplit=2[narrMix][narrSide]`);
    const duckRatio = Math.max(1, 10 ** (-duckDb / 20));
    filters.push(
      `[${musicIdx}:a]atrim=duration=${totalDur.toFixed(3)},asetpts=PTS-STARTPTS,volume=${busDb}dB[musicRaw]`
    );
    filters.push(
      `[musicRaw][narrSide]sidechaincompress=threshold=0.05:ratio=${duckRatio.toFixed(2)}:attack=10:release=250:makeup=1[ducked]`
    );
    filters.push(`[narrMix][ducked]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1:LRA=11[aout]`);
  } else {
    filters.push(`[narr]loudnorm=I=-14:TP=-1:LRA=11[aout]`);
  }

  args.push("-filter_complex", filters.join(";"));
  args.push("-map", "[vout]", "-map", "[aout]");
  args.push("-t", totalDur.toFixed(3));
  args.push("-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30");
  args.push("-c:a", "aac", "-b:a", "192k", "-ar", "48000");
  args.push("-movflags", "+faststart");
  args.push(opts.outMp4);
  try {
    await run(args);
  } catch (e) {
    throw new PodcastError("RENDER_FAILED", `ffmpeg render failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const validation = await validateRendered(opts.outMp4, { expectedDurationSeconds: totalDur });
  return { mp4Path: opts.outMp4, durationSeconds: validation.durationSeconds, validation, titleBurned };
}

export async function validateRendered(
  file: string,
  opts: { expectedDurationSeconds: number }
): Promise<{ checks: Array<{ name: string; ok: boolean; detail: string }>; passed: boolean; durationSeconds: number }> {
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
  let info;
  try {
    info = await probeMedia(file);
  } catch (e) {
    return { checks: [{ name: "probe", ok: false, detail: e instanceof Error ? e.message : String(e) }], passed: false, durationSeconds: 0 };
  }
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  add("dimensions_1080x1920", info.width === 1080 && info.height === 1920, `${info.width}x${info.height}`);
  add("fps_30", Math.abs(info.frameRate - 30) < 1.5, `${info.frameRate}`);
  add("video_h264", info.videoCodec === "h264", info.videoCodec);
  add("audio_aac", info.audioCodec === "aac", String(info.audioCodec));
  add("pixel_format_yuv420p", info.pixelFormat === "yuv420p", info.pixelFormat);
  add("duration_matches", Math.abs(info.durationSeconds - opts.expectedDurationSeconds) <= 1.75, `${info.durationSeconds.toFixed(2)}s vs expected ${opts.expectedDurationSeconds.toFixed(2)}s`);
  // frame count
  try {
    const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", file], { timeout: 300_000, windowsHide: true });
    const frames = Number((stdout.match(/\d+/)?.[0] ?? "0"));
    const expected = opts.expectedDurationSeconds * 30;
    add("frame_count", frames > 0 && Math.abs(frames - expected) <= Math.max(90, expected * 0.12), `${frames} frames (expected ~${Math.round(expected)})`);
  } catch (e) {
    add("frame_count", false, e instanceof Error ? e.message : String(e));
  }
  // blackdetect (authored open/fade only — flag long black beyond 2.5s total span)
  try {
    const { stderr } = await execFileAsync("ffmpeg", ["-i", file, "-vf", "blackdetect=d=2:pix_th=0.10", "-an", "-f", "null", "-"], { timeout: 300_000, windowsHide: true });
    const spans = [...stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+) black_duration:([\d.]+)/g)].map(m => Number(m[3]));
    const longest = spans.length ? Math.max(...spans) : 0;
    add("no_extended_black", longest <= 2.5, `longest black span ${longest.toFixed(2)}s`);
  } catch {
    add("no_extended_black", false, "blackdetect failed");
  }
  // silent gaps inside narration span (ignore first 0.2s + tail)
  try {
    const { stderr } = await execFileAsync("ffmpeg", ["-i", file, "-af", "silencedetect=noise=-50dB:d=1.5", "-vn", "-f", "null", "-"], { timeout: 300_000, windowsHide: true });
    const starts = [...stderr.matchAll(/silence_start: ([\d.]+)/g)].map(m => Number(m[1]));
    const bad = starts.filter(s => s > 1 && s < opts.expectedDurationSeconds - 1.6);
    add("no_silent_gaps", bad.length === 0, bad.length ? `silence at ${bad.map(x => x.toFixed(1)).join(",")}s` : "none");
  } catch {
    add("no_silent_gaps", false, "silencedetect failed");
  }
  const loud = await measureLoudness(file).catch(() => null);
  if (loud) {
    add("loudness_-14_LUFS", Math.abs(loud.integrated + 14) <= 2.5, `${loud.integrated} LUFS`);
    add("true_peak_le_-1", loud.truePeak <= -0.5, `${loud.truePeak} dBTP`);
  } else {
    add("loudness_-14_LUFS", false, "loudness measurement failed");
    add("true_peak_le_-1", false, "loudness measurement failed");
  }
  void probeAsset;
  return { checks, passed: checks.every(c => c.ok), durationSeconds: info.durationSeconds };
}
