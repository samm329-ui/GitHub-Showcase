import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { defaultConfig } from "../src/channels/podcast/config.js";
import { parseProbeInfo, type SourceExtractor } from "../src/channels/podcast/extract.js";
import { runPodcast } from "../src/channels/podcast/pipeline.js";
import { probeAudio } from "../src/voice.js";
import type { GroqCompletion } from "../src/groq.js";
import type { LlmCall } from "../src/channels/podcast/types.js";

const execFileAsync = promisify(execFile);

function completion(content: string): GroqCompletion {
  return { content, model: "stub", usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, retries: 0 };
}

const VTT = `WEBVTT

00:00:00.000 --> 00:00:20.000
karm karo phal ki chinta mat karo yahi gita ka sandesh hai yehi sach hai

00:00:20.000 --> 00:00:40.000
jo mann ko vasna se bharta hai woh dukh pata hai tum apne mann ko dekho

00:00:40.000 --> 00:00:55.000
dhyan se dekho aur samjho ki sach kya hai yahi baat hai
`;

function makeLlm(counter: { calls: number }): LlmCall {
  return async messages => {
    counter.calls += 1;
    const joined = messages.map(m => m.content).join("\n");
    if (joined.includes("independent evidence checker")) {
      return completion(JSON.stringify({
        results: [
          { index: 0, supportClass: "direct_support", segmentIds: ["seg-0001"], anchor: "karm karo" },
          { index: 1, supportClass: "direct_support", segmentIds: ["seg-0001"], anchor: "gita ka sandesh" },
        ],
      }));
    }
    if (joined.includes("Categories and scope")) {
      return completion(JSON.stringify({
        category_scores: { gita: 0.92, mind: 0.4, default: 0.1 },
        subtheme: "karma yoga",
        primary_argument: "Act without attachment to results",
        reasoning: ["Action is required", "Attachment causes dukh"],
        examples: [],
        scripture_references: ["Bhagavad Gita (unspecified: none invented)"],
        closing_insight: "Karm karo, phal ki chinta mat karo",
        confidence: 0.9,
      }));
    }
    // script generation
    return completion(JSON.stringify({
      title: "Karm karo phal chinta nahi",
      script: "Karm karo, phal ki chinta mat karo. Yahi Gita ka sandesh hai aur yahi sach hai.",
      claims: [
        { text: "Karm karo, phal ki chinta mat karo.", type: "argument", segmentIds: ["seg-0001"], anchorPhrases: ["karm karo"] },
        { text: "Yahi Gita ka sandesh hai aur yahi sach hai.", type: "conclusion", segmentIds: ["seg-0001"], anchorPhrases: ["gita ka sandesh"] },
      ],
    }));
  };
}

async function makeProductionTemplate(root: string, category: string): Promise<void> {
  const dir = path.join(root, category);
  await fs.mkdir(dir, { recursive: true });
  await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=0x2a3550:s=1080x1920:d=12:r=30", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-t", "12", path.join(dir, "background.mp4")], { timeout: 120_000, windowsHide: true });
  await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=0x8888cc:s=400x400:d=1:r=1", "-vf", "format=rgba", "-frames:v", "1", path.join(dir, "element.png")], { timeout: 60_000, windowsHide: true });
  await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=110:sample_rate=48000", "-t", "20", "-c:a", "pcm_s16le", path.join(dir, "music.wav")], { timeout: 60_000, windowsHide: true });
  await fs.writeFile(path.join(dir, "template.json"), JSON.stringify({
    template_status: "production_ready",
    category,
    safeZone: { x: 80, y: 700, width: 920, height: 520 },
    usageRights: "synthetic test asset",
    musicRights: "synthetic test asset",
  }, null, 2), "utf8");
}

function makeExtractor(channelId: string, flags: { captionDownloads: number; audioExtracted: boolean }): SourceExtractor {
  const probe = parseProbeInfo(
    {
      id: "abc123",
      title: "Test title",
      webpage_url: "https://www.youtube.com/watch?v=abc123",
      duration: 60,
      channel_id: channelId,
      uploader_id: channelId,
      uploader: "@AcharyaPrashant",
      formats: [{ url: "https://cdn.example.com/videoplayback?x=1" }],
      subtitles: { hi: { formats: [{ ext: "vtt", url: "https://example.com/caps.vtt" }] } },
      automatic_captions: {},
    },
    "youtube",
    "https://www.youtube.com/watch?v=abc123"
  );
  const fake = {
    probe: async () => ({
      probe,
      proxy: { url: "http://127.0.0.1:1", port: 1, close: async () => undefined, stats: () => ({ connections: 0, rejected: 0 }) },
      close: async () => undefined,
    }),
    downloadCaptions: async (_p: unknown, _proxy: unknown, workDir: string) => {
      flags.captionDownloads += 1;
      await fs.mkdir(workDir, { recursive: true });
      const file = path.join(workDir, "captions.vtt");
      await fs.writeFile(file, VTT, "utf8");
      return [{ file, ext: "vtt" }];
    },
    extractAudioWav: async () => {
      flags.audioExtracted = true;
      throw new Error("audio extraction should not be called on caption path");
    },
  };
  return fake as unknown as SourceExtractor;
}

async function setup(opts: { channelId?: string; voiceApproved?: boolean } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "podcast-e2e-"));
  const registryPath = path.join(root, "podcast-sources.json");
  await fs.writeFile(registryPath, JSON.stringify({
    version: 1,
    entries: [{ entryId: "ap-yt", platform: "youtube", channelId: "UC-APPROVED", handle: "AcharyaPrashant" }],
  }), "utf8");
  const assetsRoot = path.join(root, "assets");
  await makeProductionTemplate(assetsRoot, "gita");
  const cfg = defaultConfig();
  cfg.voice.approved = opts.voiceApproved ?? true;
  cfg.voice.profile_id = "test-narrator";
  const flags = { captionDownloads: 0, audioExtracted: false };
  const counter = { calls: 0 };
  const synthesizeFn = (async (_script: unknown, outDir: string) => {
    await fs.mkdir(outDir, { recursive: true });
    const audioPath = path.join(outDir, "narration.wav");
    await execFileAsync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000", "-t", "3", "-c:a", "pcm_s16le", audioPath], { timeout: 60_000, windowsHide: true });
    const m = await probeAudio(audioPath);
    return { audioPath, durationSeconds: m.durationMs / 1000, chunks: 1, segments: [] };
  }) as never;
  return {
    root,
    registryPath,
    assetsRoot,
    cfg,
    flags,
    counter,
    deps: {
      config: cfg,
      llm: makeLlm(counter),
      extractor: makeExtractor(opts.channelId ?? "UC-APPROVED", flags),
      synthesizeFn,
      registryPath,
      assetsRoot,
      outputRoot: path.join(root, "output"),
      dbPath: path.join(root, "db", "podcast-history.db"),
    },
  };
}

describe("podcast pipeline (offline e2e, real ffmpeg render)", () => {
  test("verified identity + suitable captions -> validated episode package, render_ready true, publication_cleared false", async () => {
    const s = await setup();
    const result = await runPodcast("https://www.youtube.com/watch?v=abc123", { deps: s.deps, log: () => undefined });
    assert.match(result.episodeId, /^BN-\d{4}-\d{3}$/);
    assert.ok(existsSync(result.mp4Path!));
    assert.equal(result.renderReady, true);
    assert.equal(result.publicationCleared, false); // rights unknown — never auto-cleared
    assert.equal(result.manifest.rights.cleanup_status, "verified");
    assert.equal(result.manifest.rights.template_status, "production_ready");
    assert.equal(result.manifest.rights.source_identity_verified, true);
    assert.equal(s.flags.audioExtracted, false);
    const manifestOnDisk = JSON.parse(await fs.readFile(path.join(result.episodeDir, "manifest.json"), "utf8"));
    assert.equal(manifestOnDisk.rights.render_ready, true);
    assert.equal(manifestOnDisk.rights.publication_cleared, false);
  });

  test("unverified creator fails closed before captions", async () => {
    const s = await setup({ channelId: "UC-OTHER" });
    await assert.rejects(
      () => runPodcast("https://www.youtube.com/watch?v=abc123", { deps: s.deps, log: () => undefined }),
      (e: any) => e.code === "SOURCE_IDENTITY_UNVERIFIED"
    );
    assert.equal(s.flags.captionDownloads, 0);
  });

  test("unapproved voice blocks at voice stage", async () => {
    const s = await setup({ voiceApproved: false });
    await assert.rejects(
      () => runPodcast("https://www.youtube.com/watch?v=abc123", { deps: s.deps, log: () => undefined }),
      (e: any) => e.code === "VOICE_NOT_APPROVED"
    );
  });

  test("resume reuses validated transcript (no second caption download)", async () => {
    const s = await setup();
    const first = await runPodcast("https://www.youtube.com/watch?v=abc123", { deps: s.deps, log: () => undefined });
    const downloadsAfterFirst = s.flags.captionDownloads;
    const second = await runPodcast("https://www.youtube.com/watch?v=abc123", {
      deps: s.deps,
      resumeEpisodeId: first.episodeId,
      log: () => undefined,
    });
    assert.equal(second.episodeId, first.episodeId);
    assert.equal(s.flags.captionDownloads, downloadsAfterFirst);
  });
});
