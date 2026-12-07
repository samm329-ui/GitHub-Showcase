import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { measureLoudness } from "../src/qa.js";
import { validateTemplateAssets, type PodcastTemplate } from "../src/channels/podcast/templates.js";

const execFileAsync = promisify(execFile);

describe("loudness measurement (qa regression)", () => {
  test("measureLoudness parses FFmpeg loudnorm JSON despite trailing muxer lines", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "podcast-loud-"));
    const wav = path.join(dir, "tone.wav");
    await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000", "-t", "2", wav], { timeout: 60_000, windowsHide: true });
    const m = await measureLoudness(wav);
    assert.ok(m, "expected a measurement, got null");
    assert.ok(Number.isFinite(m!.integrated));
    assert.ok(Number.isFinite(m!.truePeak));
    assert.ok(m!.integrated < -10 && m!.integrated > -40, `implausible integrated ${m!.integrated}`);
  });
});

describe("template asset validation", () => {
  test("production element without alpha is rejected", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "podcast-tpl-"));
    const element = path.join(dir, "element.mov");
    await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=red:s=200x200:d=1:r=30", "-c:v", "libx264", "-pix_fmt", "yuv420p", element], { timeout: 60_000, windowsHide: true });
    const tpl: PodcastTemplate = {
      category: "gita",
      dir,
      status: "production_ready",
      background: null,
      element,
      music: null,
      safeZone: { x: 80, y: 700, width: 920, height: 520 },
      resolvedFrom: "category",
      assetSha256: {},
    };
    await assert.rejects(() => validateTemplateAssets(tpl, 3), /no alpha channel/);
  });
});
