import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PodcastHistory, acquireLock, blankRights, deriveReadiness, isOwnerAlive, makeLockOwner,
  recoverStaleStages, releaseLock, sha256File, stageReusable, newStageRecord, atomicWriteJson,
} from "../src/channels/podcast/manifest.js";
import type { RightsRecord } from "../src/channels/podcast/types.js";

async function tmpDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "podcast-manifest-"));
}

describe("deriveReadiness (§13.1 matrix)", () => {
  const ready: RightsRecord = {
    ...blankRights(),
    template_status: "production_ready",
    voice_approved: true,
    cleanup_status: "verified",
    final_output_validated: true,
    manifest_persisted: true,
    package_complete: true,
    source_identity_verified: true,
  };
  test("all technical gates -> render_ready, rights unset -> not cleared", () => {
    const d = deriveReadiness(ready);
    assert.equal(d.render_ready, true);
    assert.equal(d.publication_cleared, false);
  });
  test("full rights+approval -> cleared", () => {
    const d = deriveReadiness({
      ...ready,
      source_permission_status: "verified",
      publishing_rights_verified: true,
      publication_approved: true,
      music_rights_status: "confirmed",
    });
    assert.equal(d.publication_cleared, true);
  });
  test("each technical gate flips render_ready off", () => {
    for (const patch of [
      { template_status: "test_placeholder" as const },
      { voice_approved: false },
      { cleanup_status: "acknowledged_retained" as const },
      { cleanup_status: "pending" as const },
      { cleanup_status: "failed" as const },
      { final_output_validated: false },
      { manifest_persisted: false },
      { package_complete: false },
    ]) {
      assert.equal(deriveReadiness({ ...ready, ...patch }).render_ready, false, JSON.stringify(patch));
    }
  });
  test("identity alone never clears (machine evidence != rights)", () => {
    const d = deriveReadiness({ ...ready, source_permission_status: "unknown" });
    assert.equal(d.publication_cleared, false);
  });
});

describe("episode ID allocation + SQLite", () => {
  test("sequential unique BN ids, gaps never reused", async () => {
    const dir = await tmpDir();
    const h = new PodcastHistory(path.join(dir, "podcast-history.db"));
    try {
      const a = h.allocate(2026, "run-1");
      const b = h.allocate(2026, "run-1");
      const c = h.allocate(2027, "run-1");
      assert.equal(a.episodeId, "BN-2026-001");
      assert.equal(b.episodeId, "BN-2026-002");
      assert.equal(c.episodeId, "BN-2027-001");
      h.update(a.episodeId, { status: "completed", manifestSha256: "abc", renderReady: true });
      const row = h.get(a.episodeId)!;
      assert.equal(row.status, "completed");
      assert.equal(row.render_ready, 1);
    } finally { h.close(); }
  });
});

describe("lock + PID reuse + stale stages", () => {
  test("live owner blocks; release frees; reused PID is stale", async () => {
    const dir = await tmpDir();
    const lockFile = path.join(dir, ".podcast.lock");
    const owner = await acquireLock(lockFile, "run-A");
    assert.equal(owner.pid, process.pid);
    await assert.rejects(() => acquireLock(lockFile, "run-B"), (e: any) => e.code === "PODCAST_LOCK_HELD");
    // forged stale owner: our PID but a start time long ago -> PID reuse semantics
    const forged = { ...owner, processStartedAt: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString() };
    assert.equal(await isOwnerAlive(forged), false);
    await releaseLock(lockFile, "run-A");
    assert.equal(existsSync(lockFile), false);
    const owner2 = await makeLockOwner("run-C");
    assert.ok(owner2.processStartedAt.length > 0);
    await releaseLock(lockFile, "run-C");
  });
  test("stale running stages invalidated, success untouched", async () => {
    const running = newStageRecord("transcribe");
    running.status = "running";
    running.startedAt = new Date().toISOString();
    const success = newStageRecord("probe");
    success.status = "success";
    const m = { stages: { transcribe: running, probe: success } } as never;
    const recovered = await recoverStaleStages(m);
    assert.deepEqual(recovered, ["transcribe"]);
    assert.equal(running.status, "invalidated");
    assert.equal(running.errorCode, "STAGE_INTERRUPTED");
    assert.equal(success.status, "success");
  });
});

describe("atomic writes + resume verification", () => {
  test("atomicWriteJson round-trips; tampered output not reusable", async () => {
    const dir = await tmpDir();
    const file = path.join(dir, "manifest.json");
    const hash = await atomicWriteJson(file, { hello: "world" });
    assert.equal(JSON.parse(await fs.readFile(file, "utf8")).hello, "world");
    assert.equal(hash.length, 64);
    const outFile = path.join(dir, "out.wav");
    await fs.writeFile(outFile, "bytes-1");
    const stage = newStageRecord("transcribe");
    stage.status = "success";
    stage.inputSha256 = "in";
    stage.configSha256 = "cfg";
    stage.outputSha256 = await sha256File(outFile);
    assert.equal(await stageReusable(stage, "in", "cfg", outFile), true);
    await fs.writeFile(outFile, "tampered");
    assert.equal(await stageReusable(stage, "in", "cfg", outFile), false);
    assert.equal(await stageReusable(stage, "other", "cfg", outFile), false);
  });
});
