import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PodcastError } from "./errors.js";
import type { TemplateStatus } from "./types.js";

const execFileAsync = promisify(execFile);

export type TemplateSafeZone = { x: number; y: number; width: number; height: number };

export type PodcastTemplate = {
  category: string;
  dir: string;
  status: TemplateStatus;
  background: string | null;
  element: string | null;
  music: string | null;
  safeZone: TemplateSafeZone;
  resolvedFrom: string;
  assetSha256: Record<string, string>;
};

export function defaultAssetsRoot(): string {
  return path.join(process.cwd(), "assets", "podcast", "templates");
}

async function readTemplateJson(dir: string): Promise<Partial<Record<string, unknown>>> {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, "template.json"), "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function findFirst(dir: string, names: string[]): Promise<string | null> {
  for (const n of names) {
    const p = path.join(dir, n);
    try { await fs.stat(p); return p; } catch { /* next */ }
  }
  return null;
}

/** Generate a deterministic test placeholder (1080x1920 dark background, simple element, quiet sine music). */
export async function ensurePlaceholderTemplate(rootDir: string): Promise<string> {
  const dir = path.join(rootDir, "default");
  await fs.mkdir(dir, { recursive: true });
  const bg = path.join(dir, "background.mp4");
  const el = path.join(dir, "element.png");
  const music = path.join(dir, "music.wav");
  if (!existsSync(bg)) {
    await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=0x2a3550:s=1080x1920:d=12:r=30", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-t", "12", bg], { timeout: 120_000, windowsHide: true });
  }
  if (!existsSync(el)) {
    await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=0x8888cc:s=400x400:d=1:r=1", "-vf", "format=rgba", "-frames:v", "1", el], { timeout: 60_000, windowsHide: true });
  }
  if (!existsSync(music)) {
    await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=110:sample_rate=48000", "-t", "30", "-c:a", "pcm_s16le", music], { timeout: 60_000, windowsHide: true });
  }
  const meta = path.join(dir, "template.json");
  if (!existsSync(meta)) {
    await fs.writeFile(meta, JSON.stringify({
      template_status: "test_placeholder",
      category: "default",
      safeZone: { x: 80, y: 700, width: 920, height: 520 },
      usageRights: "generated placeholder — renderer tests only, not publishable",
    }, null, 2), "utf8");
  }
  return dir;
}

export async function probeAsset(file: string): Promise<{ width: number; height: number; durationSeconds: number; pixFmts: string[]; hasAlpha: boolean }> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height,pix_fmt,duration", "-show_entries", "format=duration", "-of", "json", file], { timeout: 60_000, windowsHide: true });
  const info = JSON.parse(stdout) as any;
  const streams = (info.streams ?? []) as Array<Record<string, unknown>>;
  const v = streams.find(s => s.codec_type === "video");
  const pixFmts = streams.map(s => String(s.pix_fmt ?? "")).filter(Boolean);
  const hasAlpha = pixFmts.some(f => /yuva|rgba|argb|abgr|bgra/i.test(f));
  return {
    width: Number(v?.width ?? 0),
    height: Number(v?.height ?? 0),
    durationSeconds: Number(info.format?.duration ?? v?.duration ?? 0),
    pixFmts,
    hasAlpha,
  };
}

export async function resolveTemplate(
  category: string,
  opts: { assetsRoot?: string; narrationSeconds?: number; allowPlaceholderGeneration?: boolean } = {}
): Promise<PodcastTemplate> {
  const root = opts.assetsRoot ?? defaultAssetsRoot();
  const candidates = [
    { dir: path.join(root, category), from: "category" },
    { dir: path.join(root, "default"), from: "default" },
  ];
  for (const cand of candidates) {
    const meta = await readTemplateJson(cand.dir);
    const statusRaw = String(meta.template_status ?? "");
    const background = await findFirst(cand.dir, ["background.mp4", "background.jpg", "background.png"]);
    const element = await findFirst(cand.dir, ["element.png", "element.mov", "element.webm"]);
    const music = await findFirst(cand.dir, ["music.mp3", "music.wav"]);
    let status: TemplateStatus;
    if (statusRaw === "production_ready" || statusRaw === "test_placeholder") status = statusRaw;
    else if (background && element) status = "test_placeholder";
    else continue;
    const safe = (meta.safeZone ?? {}) as Partial<TemplateSafeZone>;
    return {
      category,
      dir: cand.dir,
      status,
      background,
      element,
      music,
      safeZone: {
        x: Number(safe.x ?? 80), y: Number(safe.y ?? 700),
        width: Number(safe.width ?? 920), height: Number(safe.height ?? 520),
      },
      resolvedFrom: cand.from,
      assetSha256: {},
    };
  }
  if (opts.allowPlaceholderGeneration !== false) {
    const dir = await ensurePlaceholderTemplate(root);
    const meta = await readTemplateJson(dir);
    void meta;
    return resolveTemplate(category, { assetsRoot: root, narrationSeconds: opts.narrationSeconds, allowPlaceholderGeneration: false });
  }
  throw new PodcastError("TEMPLATE_NOT_FOUND", `no template for category ${category} under ${root}`, root);
}

/** Validate loaded assets for a narration of the given length. Throws TEMPLATE/RENDER diagnostics. */
export async function validateTemplateAssets(tpl: PodcastTemplate, narrationSeconds: number): Promise<string[]> {
  const warnings: string[] = [];
  if (tpl.background) {
    const info = await probeAsset(tpl.background);
    if (info.width && info.height && (info.width < 1080 || info.height < 1920)) {
      // Cover-crop can upscale, but spec requires at least 1080x1920 source: warn loudly for placeholders, fail for production.
      const msg = `background ${info.width}x${info.height} below 1080x1920`;
      if (tpl.status === "production_ready") throw new PodcastError("TEMPLATE_NOT_FOUND", msg, tpl.background);
      warnings.push(msg);
    }
    if (/\.(mp4|mov|webm)$/i.test(tpl.background) && info.durationSeconds > 0 && info.durationSeconds < 10 && tpl.status === "production_ready") {
      warnings.push(`background loop only ${info.durationSeconds.toFixed(1)}s (<10s spec minimum)`);
    }
  }
  if (tpl.element) {
    const info = await probeAsset(tpl.element);
    if (/\.(mov|webm|png)$/i.test(tpl.element) && !info.hasAlpha) {
      const msg = `foreground element has no alpha channel (${info.pixFmts.join(",") || "unknown"}): ${tpl.element}`;
      if (tpl.status === "production_ready") throw new PodcastError("RENDER_FAILED", msg, tpl.element);
      warnings.push(msg);
    }
  }
  if (tpl.music) {
    const info = await probeAsset(tpl.music);
    if (info.durationSeconds > 0 && info.durationSeconds < narrationSeconds) {
      warnings.push(`music ${info.durationSeconds.toFixed(1)}s shorter than narration ${narrationSeconds.toFixed(1)}s — will loop`);
    }
  } else {
    warnings.push("no music asset in template");
  }
  return warnings;
}
