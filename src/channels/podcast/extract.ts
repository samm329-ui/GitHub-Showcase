/**
 * Source extraction via yt-dlp (Spec §6, §9).
 * Class S flow: probe (metadata only) → validate every discovered
 * format/manifest/subtitle URL → Requirement B manifest segment
 * validation → only then media/caption download through the
 * Requirement A CONNECT proxy (yt-dlp pointed at it via env).
 */
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PodcastError, defaultSleep, isTransientMessage } from "./errors.js";
import {
  fetchViaProxy,
  platformForHost,
  startEgressProxy,
  validateDiscoveredUrl,
  validateSourceUrl,
  type EgressProxy,
} from "./security.js";
import type { CaptionTrack, Platform, SourceProbe } from "./types.js";

const execFileAsync = promisify(execFile);

export type ExecFn = (cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv; timeoutMs: number; cwd?: string }) => Promise<{ stdout: string; stderr: string }>;

export const realExec: ExecFn = async (cmd, args, opts) => {
  const { stdout, stderr } = await execFileAsync(cmd, args, { env: opts.env, timeout: opts.timeoutMs, maxBuffer: 64 * 1024 * 1024, cwd: opts.cwd, windowsHide: true });
  return { stdout: String(stdout), stderr: String(stderr) };
};

export function resolveYtDlp(): { command: string; argsPrefix: string[] } {
  const env = process.env.YT_DLP;
  if (env) return { command: env, argsPrefix: [] };
  const venvExe = path.join(process.cwd(), ".venv", "Scripts", "yt-dlp.exe");
  if (existsSync(venvExe)) return { command: venvExe, argsPrefix: [] };
  const venvBin = path.join(process.cwd(), ".venv", "bin", "yt-dlp");
  if (existsSync(venvBin)) return { command: venvBin, argsPrefix: [] };
  const venvPy = path.join(process.cwd(), ".venv", "Scripts", "python.exe");
  if (existsSync(venvPy)) return { command: venvPy, argsPrefix: ["-m", "yt_dlp"] };
  return { command: "yt-dlp", argsPrefix: [] };
}

export async function assertYtDlp(exec: ExecFn = realExec): Promise<boolean> {
  const { command, argsPrefix } = resolveYtDlp();
  try {
    await exec(command, [...argsPrefix, "--version"], { env: process.env, timeoutMs: 15_000 });
    return true;
  } catch {
    return false;
  }
}

function proxyEnv(proxy: EgressProxy | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (proxy) {
    env.http_proxy = proxy.url;
    env.https_proxy = proxy.url;
    env.HTTP_PROXY = proxy.url;
    env.HTTPS_PROXY = proxy.url;
    env.no_proxy = "";
    env.NO_PROXY = "";
    env.all_proxy = proxy.url;
    env.ALL_PROXY = proxy.url;
  }
  return env;
}

async function runYtDlp(
  args: string[],
  opts: { exec: ExecFn; proxy: EgressProxy | null; sleep: (ms: number) => Promise<void>; timeoutMs?: number; cwd?: string }
): Promise<string> {
  const { command, argsPrefix } = resolveYtDlp();
  const delays = [1000, 2000];
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const r = await opts.exec(command, [...argsPrefix, ...args], { env: proxyEnv(opts.proxy), timeoutMs: opts.timeoutMs ?? 300_000, cwd: opts.cwd });
      return r.stdout;
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      const stderr = (e as { stderr?: string })?.stderr ?? msg;
      if (/not found|ENOENT|No such file/i.test(msg) && attempt === 1) {
        throw new PodcastError("YTDLP_NOT_FOUND", `yt-dlp not available (${command}): ${stderr.slice(0, 300)}`, "install yt-dlp into .venv (requirements.txt) or set YT_DLP");
      }
      if (attempt < 3 && isTransientMessage(stderr)) {
        if (/sign in|login|private|deleted|age.?gate|403|Forbidden/i.test(stderr) && !/429|503|rate/i.test(stderr)) break;
        await opts.sleep(delays[attempt - 1]!);
        continue;
      }
      break;
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  const stderr = (lastErr as { stderr?: string })?.stderr ?? msg;
  if (/sign in|login required|cookies/i.test(stderr)) {
    throw new PodcastError("INSTA_ACCESS_BLOCKED", `extraction requires authentication (anonymous only): ${stderr.slice(0, 300)}`, stderr.slice(0, 500));
  }
  throw new PodcastError("SOURCE_UNAVAILABLE", `yt-dlp extraction failed: ${stderr.slice(0, 400)}`, stderr.slice(0, 1000), isTransientMessage(stderr), true);
}

function trackKind(auto: boolean, id: string, exts: Array<{ ext?: string }>): CaptionTrack["kind"] {
  void exts;
  // e.g. auto track "hi-en" = Hindi speech translated to English text.
  if (/^[a-z]{2}-[a-z]{2}$/.test(id) && !id.endsWith("-orig")) return "translated";
  return auto ? "automatic" : "manual";
}

export function parseProbeInfo(raw: Record<string, unknown>, platform: Platform, webpageUrl: string): SourceProbe {
  const formats = (Array.isArray(raw.formats) ? raw.formats : []) as Array<Record<string, unknown>>;
  const manifestUrls: string[] = [];
  const formatUrls: string[] = [];
  for (const f of formats) {
    if (typeof f.url === "string") formatUrls.push(f.url);
    for (const key of ["manifest_url", "hls_manifest_url", "dash_manifest_url"]) {
      if (typeof f[key] === "string") manifestUrls.push(f[key] as string);
    }
  }
  // requested_format(s) URLs count as discovered URLs too
  const req = raw.requested_formats as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(req)) for (const f of req) if (typeof f.url === "string") formatUrls.push(f.url);

  const tracks: CaptionTrack[] = [];
  const collect = (obj: unknown, auto: boolean) => {
    if (!obj || typeof obj !== "object") return;
    for (const [lang, val] of Object.entries(obj as Record<string, unknown>)) {
      if (!val || typeof val !== "object") continue;
      const fmts = (val as Record<string, unknown>).formats as Array<Record<string, unknown>> | undefined;
      const list = Array.isArray(fmts) ? fmts.map(f => ({ ext: String(f.ext ?? ""), url: typeof f.url === "string" ? f.url : undefined })) : [];
      const base = lang.split("-")[0] ?? lang;
      tracks.push({
        id: lang,
        language: base,
        kind: trackKind(auto, lang, list),
        formats: list,
        isOriginalLanguage: base === "hi" || base === "en" ? true : "unknown",
      });
    }
  };
  collect(raw.subtitles, false);
  collect(raw.automatic_captions, true);
  // Keep only hi/en-family tracks (spec §6.3), dedup by id+kind
  const seen = new Set<string>();
  const captionTracks = tracks.filter(t => {
    const key = `${t.kind}:${t.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return t.id === "hi" || t.id === "en" || t.id === "hi-orig" || t.id === "en-orig" || t.id.startsWith("hi-") || t.id.startsWith("en-");
  });

  return {
    platform,
    sourceId: String(raw.id ?? ""),
    webpageUrl: String(raw.webpage_url ?? webpageUrl),
    title: String(raw.title ?? ""),
    durationSeconds: Number(raw.duration ?? 0),
    channelId: typeof raw.channel_id === "string" ? raw.channel_id : null,
    uploaderId: typeof raw.uploader_id === "string" ? raw.uploader_id : null,
    uploader: typeof raw.uploader === "string" ? raw.uploader : null,
    channel: typeof raw.channel === "string" ? raw.channel : null,
    formats,
    manifestUrls: [...new Set(manifestUrls)],
    captionTracks,
    raw: { ...raw, __formatUrls: formatUrls },
  };
}

export function discoveredUrlsOf(probe: SourceProbe): string[] {
  const urls = new Set<string>(probe.manifestUrls);
  const fmt = (probe.raw.__formatUrls as string[] | undefined) ?? [];
  for (const u of fmt) urls.add(u);
  for (const t of probe.captionTracks) for (const f of t.formats) if (f.url) urls.add(f.url);
  return [...urls];
}

export function hlsSegmentUrls(manifestText: string, manifestUrl: string): string[] {
  const out: string[] = [];
  for (const line of manifestText.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) {
      const m = /URI="([^"]+)"/.exec(t);
      if (m) out.push(new URL(m[1]!, manifestUrl).href);
      continue;
    }
    out.push(new URL(t, manifestUrl).href);
  }
  return out;
}

export function dashSegmentUrls(mpdText: string, manifestUrl: string): string[] {
  const out: string[] = [];
  for (const m of mpdText.matchAll(/<BaseURL>([^<]+)<\/BaseURL>/g)) out.push(new URL(m[1]!.trim(), manifestUrl).href);
  for (const m of mpdText.matchAll(/media="([^"]+)"/g)) {
    if (!m[1]!.includes("$")) out.push(new URL(m[1]!, manifestUrl).href);
  }
  return out;
}

/** Requirement B: fetch each manifest through the pinned proxy and validate every referenced segment URL BEFORE any media fetch. */
export async function validateManifests(
  probe: SourceProbe,
  proxy: EgressProxy,
  fetcher: (url: URL) => Promise<{ status: number; body: string }> = async url => fetchViaProxy(proxy.url, url),
  lookup?: Parameters<typeof import("./security.js").resolvePublicAddresses>[1]
): Promise<{ validatedManifests: number; validatedSegmentUrls: number }> {
  let segs = 0;
  for (const mUrl of probe.manifestUrls) {
    const u = validateDiscoveredUrl(mUrl);
    const res = await fetcher(u);
    if (res.status < 200 || res.status >= 300) {
      throw new PodcastError("SOURCE_UNAVAILABLE", `manifest fetch HTTP ${res.status}: ${mUrl}`, mUrl.slice(0, 300), res.status >= 500, true);
    }
    const isDdash = /<MPD[\s>]/.test(res.body.slice(0, 2000)) || /\.mpd($|\?)/i.test(mUrl);
    const found = isDdash ? dashSegmentUrls(res.body, mUrl) : hlsSegmentUrls(res.body, mUrl);
    for (const s of found) validateDiscoveredUrl(s);
    segs += found.length;
    const { resolvePublicAddresses } = await import("./security.js");
    for (const s of found) await resolvePublicAddresses(new URL(s).hostname, lookup);
  }
  return { validatedManifests: probe.manifestUrls.length, validatedSegmentUrls: segs };
}

export type ExtractorDeps = {
  exec?: ExecFn;
  sleep?: (ms: number) => Promise<void>;
  startProxy?: () => Promise<EgressProxy>;
  fetchManifest?: (url: URL) => Promise<{ status: number; body: string }>;
};

export class SourceExtractor {
  constructor(private readonly deps: ExtractorDeps = {}) {}

  private exec(): ExecFn { return this.deps.exec ?? realExec; }
  private sleep(): (ms: number) => Promise<void> { return this.deps.sleep ?? defaultSleep; }

  async probe(inputUrl: string): Promise<{ probe: SourceProbe; proxy: EgressProxy; close: () => Promise<void> }> {
    const { url, platform } = validateSourceUrl(inputUrl);
    const proxy = await (this.deps.startProxy ?? (() => startEgressProxy()))();
    try {
      const stdout = await runYtDlp(
        ["--dump-single-json", "--skip-download", "--no-warnings", "--no-playlist", url.href],
        { exec: this.exec(), proxy, sleep: this.sleep() }
      );
      const jsonStart = stdout.indexOf("{");
      if (jsonStart < 0) throw new PodcastError("SOURCE_UNAVAILABLE", "yt-dlp probe returned no JSON", stdout.slice(0, 300));
      const raw = JSON.parse(stdout.slice(jsonStart)) as Record<string, unknown>;
      const probe = parseProbeInfo(raw, platform, url.href);
      // Final webpage URL revalidation (redirect defence, spec §6.2)
      if (probe.webpageUrl && probe.webpageUrl !== url.href) {
        const finalChecked = validateSourceUrl(probe.webpageUrl);
        if (finalChecked.platform !== platform) {
          throw new PodcastError("URL_REJECTED", `redirect changed platform ${platform} -> ${finalChecked.platform}`, probe.webpageUrl);
        }
      }
      // Requirement B + discovered-URL validation before any media fetch
      for (const d of discoveredUrlsOf(probe)) validateDiscoveredUrl(d);
      if (probe.manifestUrls.length) {
        await validateManifests(probe, proxy, this.deps.fetchManifest);
      }
      return { probe, proxy, close: () => proxy.close() };
    } catch (e) {
      await proxy.close().catch(() => undefined);
      throw e;
    }
  }

  async downloadCaptions(probe: SourceProbe, proxy: EgressProxy, workDir: string, track: CaptionTrack): Promise<Array<{ file: string; ext: string }>> {
    await fs.mkdir(workDir, { recursive: true });
    const url = probe.webpageUrl;
    await runYtDlp(
      ["--skip-download", "--no-warnings", "--no-playlist", "--write-subs", "--write-auto-subs", "--sub-langs", track.id, "--sub-format", "srt/vtt/best", "-o", path.join(workDir, "captions.%(ext)s"), url],
      { exec: this.exec(), proxy, sleep: this.sleep(), cwd: workDir }
    );
    const files = (await fs.readdir(workDir)).filter(f => f.startsWith("captions.")).map(f => ({ file: path.join(workDir, f), ext: path.extname(f).slice(1).toLowerCase() }));
    if (!files.length) throw new PodcastError("CAPTIONS_UNSUITABLE", "yt-dlp produced no caption files", track.id);
    files.sort((a, b) => (a.ext === "vtt" ? -1 : 1) - (b.ext === "vtt" ? -1 : 1));
    return files;
  }

  async extractAudioWav(probe: SourceProbe, proxy: EgressProxy, workDir: string): Promise<{ wavPath: string; sourceMediaPath: string }> {
    await fs.mkdir(workDir, { recursive: true });
    const sourceMediaPath = path.join(workDir, "source-media.bin");
    await runYtDlp(
      ["--no-warnings", "--no-playlist", "-f", "ba/b[height<=720]/b", "-o", sourceMediaPath, probe.webpageUrl],
      { exec: this.exec(), proxy, sleep: this.sleep(), timeoutMs: 600_000, cwd: workDir }
    );
    // yt-dlp may append an extension; find the produced file
    const entries = await fs.readdir(workDir);
    const produced = entries.find(e => e.startsWith("source-media.bin")) ?? entries.find(e => e.startsWith("source-media"));
    if (!produced) throw new PodcastError("SOURCE_UNAVAILABLE", "yt-dlp produced no media file", entries.join(","));
    const mediaPath = path.join(workDir, produced);
    const wavPath = path.join(workDir, "audio-16k-mono.wav");
    await execFileAsync("ffmpeg", ["-y", "-i", mediaPath, "-ar", "16000", "-ac", "1", wavPath], { timeout: 300_000, windowsHide: true });
    return { wavPath, sourceMediaPath: mediaPath };
  }
}

export function platformOfUrl(input: string): Platform {
  return platformForHost(new URL(input).hostname.toLowerCase()) ?? (() => { throw new PodcastError("URL_REJECTED", `unlisted host: ${input}`); })();
}

/** Delete temp media and verify absence; returns the §9.3 cleanup transition inputs. */
export async function attemptCleanup(paths: string[]): Promise<{ status: "verified" | "failed"; failures: string[] }> {
  const failures: string[] = [];
  for (const p of paths) {
    try {
      await fs.rm(p, { force: true });
      const still = await fs.stat(p).then(() => true).catch(() => false);
      if (still) failures.push(p);
    } catch {
      failures.push(p);
    }
  }
  return { status: failures.length ? "failed" : "verified", failures };
}

// ---------------------------------------------------------- subtitle parsing

export function parseTimestamp(t: string): number {
  const m = t.trim().replace(",", ".").match(/(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{1,3})/);
  if (!m) return Number.NaN;
  const h = Number(m[1] ?? 0), min = Number(m[2]), s = Number(m[3]), ms = Number((m[4] ?? "0").padEnd(3, "0"));
  return h * 3600 + min * 60 + s + ms / 1000;
}

export function parseSubtitles(content: string): Array<{ start: number; end: number; text: string }> {
  const text = content.replace(/\r\n/g, "\n");
  const blocks = text.split(/\n\s*\n/);
  const out: Array<{ start: number; end: number; text: string }> = [];
  for (const block of blocks) {
    const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
    const timeLine = lines.find(l => l.includes("-->"));
    if (!timeLine) continue;
    const [a, b] = timeLine.split("-->").map(x => x.trim().split(/\s+/)[0] ?? "");
    const start = parseTimestamp(a);
    const end = parseTimestamp(b);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const textLines = lines.filter(l => !l.includes("-->") && !/^\d+$/.test(l) && !l.startsWith("WEBVTT") && !l.startsWith("Kind:") && !l.startsWith("Language:"));
    const clean = textLines.join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (clean) out.push({ start, end, text: clean });
  }
  return out;
}
