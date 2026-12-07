import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadPodcastConfig, loadSourceRegistry, validateConfig, defaultConfig } from "../src/channels/podcast/config.js";
import { verifyCreatorIdentity, assertIdentityVerified } from "../src/channels/podcast/security.js";
import { parseProbeInfo } from "../src/channels/podcast/extract.js";
import { validateClassAEndpoint } from "../src/channels/podcast/security.js";
import type { SourceRegistry } from "../src/channels/podcast/types.js";

function tmpRegistry(entries: unknown[]): { registry: SourceRegistry; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "podcast-reg-"));
  const file = path.join(dir, "podcast-sources.json");
  fs.writeFileSync(file, JSON.stringify({ version: 3, entries }), "utf8");
  return { registry: loadSourceRegistry(file), dir };
}

describe("config", () => {
  test("defaults validate; locked video enforced", () => {
    const cfg = validateConfig(defaultConfig());
    assert.equal(cfg.video.width, 1080);
    assert.equal(cfg.voice.approved, false);
    assert.equal(cfg.evidence.max_false_acceptance_rate, null);
    assert.throws(() => validateConfig({ video: { width: 720, height: 1280, fps: 30 } }), (e: any) => e.code === "CONFIG_INVALID");
  });
  test("repo config file loads", () => {
    const cfg = loadPodcastConfig(path.join(process.cwd(), "config", "podcast.config.json"));
    assert.equal(cfg.script.default_mode, "faithful");
  });
  test("missing registry file = empty (fail closed), hash present", () => {
    const reg = loadSourceRegistry(path.join(os.tmpdir(), "definitely-missing-podcast-registry.json"));
    assert.equal(reg.entries.length, 0);
    assert.ok(reg.sha256.length === 64);
  });
});

describe("creator identity", () => {
  const probe = (extra: Record<string, unknown>) =>
    parseProbeInfo({ id: "v1", title: "Acharya Prashant explains truth", webpage_url: "https://www.youtube.com/watch?v=v1", duration: 100, ...extra }, "youtube", "https://www.youtube.com/watch?v=v1");

  test("channel ID match verifies", () => {
    const { registry } = tmpRegistry([{ entryId: "ap-yt", platform: "youtube", channelId: "UC-APPROVED", handle: "AcharyaPrashant" }]);
    const r = verifyCreatorIdentity(probe({ channel_id: "UC-APPROVED", uploader_id: "@AcharyaPrashant", uploader: "@AcharyaPrashant" }), registry);
    assert.equal(r.verified, true);
    assert.doesNotThrow(() => assertIdentityVerified(r));
    assert.equal(r.registryVersion, 3);
  });
  test("title mentioning creator does NOT verify", () => {
    const { registry } = tmpRegistry([{ entryId: "ap-yt", platform: "youtube", channelId: "UC-APPROVED" }]);
    const r = verifyCreatorIdentity(probe({ channel_id: "UC-OTHER", uploader_id: "@SomeoneElse", uploader: "Someone Else" }), registry);
    assert.equal(r.verified, false);
    assert.throws(() => assertIdentityVerified(r), (e: any) => e.code === "SOURCE_IDENTITY_UNVERIFIED");
  });
  test("handle-only match does NOT verify (no stable ID probed)", () => {
    const { registry } = tmpRegistry([{ entryId: "ap-ig", platform: "instagram", accountId: "IG-123", handle: "acharyaprashant" }]);
    const p = parseProbeInfo(
      { id: "r1", title: "reel", webpage_url: "https://www.instagram.com/reel/x/", duration: 30, uploader: "@acharyaprashant" },
      "instagram",
      "https://www.instagram.com/reel/x/"
    );
    const r = verifyCreatorIdentity(p, registry);
    assert.equal(r.verified, false);
    assert.deepEqual(r.matchedFields, ["handle_only_not_sufficient"]);
  });
  test("empty registry verifies nothing", () => {
    const { registry } = tmpRegistry([]);
    assert.equal(verifyCreatorIdentity(probe({ channel_id: "UC-APPROVED" }), registry).verified, false);
  });
});

describe("Class A endpoint policy", () => {
  test("https configured origin ok; http/credentials rejected", () => {
    assert.ok(validateClassAEndpoint("https://api.groq.com/openai/v1"));
    assert.throws(() => validateClassAEndpoint("http://api.groq.com"), (e: any) => e.code === "CONFIG_INVALID");
    assert.throws(() => validateClassAEndpoint("https://user:key@api.groq.com"), (e: any) => e.code === "CONFIG_INVALID");
    assert.ok(validateClassAEndpoint("http://localhost:9999", { allowLocalException: true }));
  });
});
