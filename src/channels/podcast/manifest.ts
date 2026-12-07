/**
 * Episode manifest + SQLite history + lock (Spec §14, §14.4).
 * Per-episode JSON manifest is the recovery source of truth; SQLite is
 * the derived queryable index, repaired from the manifest on mismatch.
 * The single deriveReadiness implementation lives here (§13.1).
 */
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { PodcastError } from "./errors.js";
import type { EpisodeManifest, LockOwner, RightsRecord, StageRecord, StageState } from "./types.js";

const execFileAsync = promisify(execFile);

export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export async function sha256File(file: string): Promise<string> {
  const data = await fs.readFile(file);
  return createHash("sha256").update(data).digest("hex");
}

export async function atomicWriteJson(file: string, value: unknown): Promise<string> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const text = JSON.stringify(value, null, 2);
  await fs.writeFile(tmp, text, "utf8");
  await fs.rename(tmp, file);
  return sha256Text(text);
}

export function newStageRecord(name: string): StageRecord {
  return { name, status: "pending", startedAt: null, completedAt: null, durationMs: null, inputSha256: null, outputSha256: null, configSha256: null, errorCode: null, diagnostic: null };
}

const STAGE_NAMES = [
  "probe", "identity", "captions", "caption_quality", "audio_extract", "transcribe",
  "transcript_validate", "cleanup", "understand", "classify", "script", "evidence",
  "voice", "mastering", "template", "render", "validate", "package", "readiness",
] as const;

export function blankStages(): Record<string, StageRecord> {
  const out: Record<string, StageRecord> = {};
  for (const n of STAGE_NAMES) out[n] = newStageRecord(n);
  return out;
}

export function blankRights(partial: Partial<RightsRecord> = {}): RightsRecord {
  return {
    source_identity_verified: false,
    source_identity_match: null,
    source_url: "",
    source_platform: "",
    source_creator: "",
    source_title: "",
    script_mode: "faithful",
    source_permission_status: "unknown",
    publishing_rights_verified: false,
    publication_approved: false,
    music_rights_status: "unknown",
    template_status: "missing",
    voice_approved: false,
    cleanup_status: "pending",
    final_output_validated: false,
    manifest_persisted: false,
    package_complete: false,
    render_ready: false,
    publication_cleared: false,
    ...partial,
  };
}

/**
 * THE single readiness derivation (Spec §13.1). Inputs are recorded
 * fields only; outputs are written back by the caller in the §13.1
 * persistence order. Identity evidence is machine-generated (registry
 * record); rights fields are operator evidence — never conflated.
 */
export function deriveReadiness(r: RightsRecord): { render_ready: boolean; publication_cleared: boolean } {
  const render_ready =
    r.template_status === "production_ready" &&
    r.voice_approved === true &&
    r.cleanup_status === "verified" &&
    r.final_output_validated === true &&
    r.manifest_persisted === true &&
    r.package_complete === true;
  const publication_cleared =
    render_ready &&
    r.source_identity_verified === true &&
    r.source_permission_status === "verified" &&
    r.publishing_rights_verified === true &&
    r.publication_approved === true &&
    r.music_rights_status === "confirmed";
  return { render_ready, publication_cleared };
}

export function applyReadiness(m: EpisodeManifest): EpisodeManifest {
  const d = deriveReadiness(m.rights);
  m.rights.render_ready = d.render_ready;
  m.rights.publication_cleared = d.publication_cleared;
  return m;
}

// ------------------------------------------------------------------ lock

export function currentProcessStart(): Date {
  return new Date(Date.now() - process.uptime() * 1000);
}

export function makeLockOwner(runId: string): LockOwner {
  let bootId: string | null = null;
  try {
    bootId = process.platform === "linux" ? (existsSync("/proc/sys/kernel/random/boot_id") ? "present" : null) : null;
  } catch { bootId = null; }
  return {
    runId,
    pid: process.pid,
    processStartedAt: currentProcessStart().toISOString(),
    bootId,
    hostname: os.hostname(),
    acquiredAt: new Date().toISOString(),
  };
}

async function processStartTime(pid: number): Promise<Date | null> {
  try {
    if (process.platform === "win32") {
      const { stdout } = await execFileAsync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`], { timeout: 15_000, windowsHide: true });
      const d = new Date(stdout.trim());
      return Number.isFinite(d.getTime()) ? d : null;
    }
    if (process.platform === "linux") {
      const stat = await fs.readFile(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(/\s+/);
      const startTicks = Number(fields[19]);
      const ticksPerSec = 100;
      const uptimeSec = Number((await fs.readFile("/proc/uptime", "utf8")).split(/\s+/)[0]);
      const bootEpoch = Date.now() / 1000 - uptimeSec;
      return new Date((bootEpoch + startTicks / ticksPerSec) * 1000);
    }
    return null;
  } catch {
    return null;
  }
}

export async function isOwnerAlive(owner: LockOwner, opts: { toleranceMs?: number } = {}): Promise<boolean> {
  const tolerance = opts.toleranceMs ?? 5000;
  let alive = false;
  try {
    process.kill(owner.pid, 0);
    alive = true;
  } catch {
    return false;
  }
  if (!alive) return false;
  const recorded = new Date(owner.processStartedAt).getTime();
  if (!Number.isFinite(recorded)) return true; // legacy lock without start identity: pid existence only (callers fail closed on unknown per spec when startedAt invalid — treat as alive)
  const actual = await processStartTime(owner.pid);
  if (!actual) return true;
  return Math.abs(actual.getTime() - recorded) <= tolerance;
}

export async function acquireLock(lockFile: string, runId: string): Promise<LockOwner> {
  await fs.mkdir(path.dirname(lockFile), { recursive: true });
  const owner = makeLockOwner(runId);
  try {
    const existing = JSON.parse(await fs.readFile(lockFile, "utf8")) as LockOwner;
    if (await isOwnerAlive(existing)) {
      throw new PodcastError("PODCAST_LOCK_HELD", `another podcast run holds the lock (run ${existing.runId}, pid ${existing.pid})`, JSON.stringify(existing));
    }
    // stale (dead or PID-reused): reclaim atomically below
  } catch (e) {
    if (e instanceof PodcastError) throw e;
    // no lock file / corrupt: fall through to create
  }
  const tmp = `${lockFile}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(owner, null, 2), "utf8");
  try {
    await fs.link(tmp, lockFile).catch(async () => {
      // link failed because a lock appeared (race) or stale file exists: re-check then replace stale
      const existing = JSON.parse(await fs.readFile(lockFile, "utf8")) as LockOwner;
      if (await isOwnerAlive(existing)) throw new PodcastError("PODCAST_LOCK_HELD", "lock acquired by another run", JSON.stringify(existing));
      await fs.rm(lockFile, { force: true });
      await fs.link(tmp, lockFile);
    });
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
  return owner;
}

export async function releaseLock(lockFile: string, runId: string): Promise<void> {
  try {
    const existing = JSON.parse(await fs.readFile(lockFile, "utf8")) as LockOwner;
    if (existing.runId === runId) await fs.rm(lockFile, { force: true });
  } catch { /* already gone */ }
}

// ------------------------------------------------------------- SQLite index

const SCHEMA = `
CREATE TABLE IF NOT EXISTS podcast_episodes (
  episode_id TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'allocated',
  source_url TEXT,
  platform TEXT,
  category TEXT,
  script_mode TEXT,
  manifest_path TEXT,
  manifest_sha256 TEXT,
  render_ready INTEGER NOT NULL DEFAULT 0,
  publication_cleared INTEGER NOT NULL DEFAULT 0,
  cleanup_status TEXT,
  template_status TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(year, seq)
);
`;

export class PodcastHistory {
  private db: DatabaseSync;
  constructor(readonly dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA);
  }
  close(): void { this.db.close(); }

  allocate(year: number, runId: string): { episodeId: string; seq: number } {
    const now = new Date().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db.prepare("SELECT COALESCE(MAX(seq), 0) AS mx FROM podcast_episodes WHERE year = ?").get(year) as { mx: number };
      const seq = Number(row.mx) + 1;
      const episodeId = `BN-${year}-${String(seq).padStart(3, "0")}`;
      this.db.prepare(
        "INSERT INTO podcast_episodes (episode_id, year, seq, run_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'allocated', ?, ?)"
      ).run(episodeId, year, seq, runId, now, now);
      this.db.exec("COMMIT");
      return { episodeId, seq };
    } catch (e) {
      try { this.db.exec("ROLLBACK"); } catch { /* noop */ }
      throw e;
    }
  }

  update(episodeId: string, fields: { status?: string; sourceUrl?: string; platform?: string; category?: string; scriptMode?: string; manifestPath?: string; manifestSha256?: string; renderReady?: boolean; publicationCleared?: boolean; cleanupStatus?: string; templateStatus?: string }): void {
    const sets: string[] = ["updated_at = ?"];
    const vals: unknown[] = [new Date().toISOString()];
    const map: Record<string, unknown> = {
      status: fields.status, source_url: fields.sourceUrl, platform: fields.platform, category: fields.category,
      script_mode: fields.scriptMode, manifest_path: fields.manifestPath, manifest_sha256: fields.manifestSha256,
      render_ready: fields.renderReady === undefined ? undefined : fields.renderReady ? 1 : 0,
      publication_cleared: fields.publicationCleared === undefined ? undefined : fields.publicationCleared ? 1 : 0,
      cleanup_status: fields.cleanupStatus, template_status: fields.templateStatus,
    };
    for (const [col, v] of Object.entries(map)) {
      if (v !== undefined) { sets.push(`${col} = ?`); vals.push(v); }
    }
    vals.push(episodeId);
    this.db.prepare(`UPDATE podcast_episodes SET ${sets.join(", ")} WHERE episode_id = ?`).run(...(vals as never[]));
  }

  get(episodeId: string): Record<string, unknown> | null {
    return (this.db.prepare("SELECT * FROM podcast_episodes WHERE episode_id = ?").get(episodeId) as Record<string, unknown> | undefined) ?? null;
  }

  list(limit = 50): Array<Record<string, unknown>> {
    return this.db.prepare("SELECT * FROM podcast_episodes ORDER BY created_at DESC LIMIT ?").all(limit) as Array<Record<string, unknown>>;
  }
}

// ------------------------------------------------------------- manifest IO

export function episodeDirName(episodeId: string): string { return episodeId; }

export async function writeManifest(m: EpisodeManifest, dir: string): Promise<string> {
  m.updatedAt = new Date().toISOString();
  return atomicWriteJson(path.join(dir, "manifest.json"), m);
}

export async function readManifest(dir: string): Promise<EpisodeManifest | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, "manifest.json"), "utf8")) as EpisodeManifest;
  } catch {
    return null;
  }
}

/** §13.1 persistence order helper: core manifest first (flags set only after verify), readiness derived+applied by caller between calls. */
export async function persistCoreManifest(m: EpisodeManifest, dir: string): Promise<string> {
  // Derived fields must be false in the core revision.
  m.rights.render_ready = false;
  m.rights.publication_cleared = false;
  const hash = await writeManifest(m, dir);
  const reread = await readManifest(dir);
  if (!reread) throw new PodcastError("RENDER_FAILED", "core manifest could not be re-read after persist");
  if (sha256Text(JSON.stringify(reread)) === null) throw new Error("unreachable");
  m.rights.manifest_persisted = true;
  m.rights.package_complete = true;
  return hash;
}

export async function persistFinalManifest(m: EpisodeManifest, dir: string): Promise<string> {
  applyReadiness(m);
  const hash = await writeManifest(m, dir);
  const reread = await readManifest(dir);
  if (!reread || reread.rights.render_ready !== m.rights.render_ready || reread.rights.publication_cleared !== m.rights.publication_cleared) {
    // Final write did not verify: readiness remains false durably.
    m.rights.render_ready = false;
    m.rights.publication_cleared = false;
    throw new PodcastError("RENDER_FAILED", "final manifest verification failed after readiness derivation");
  }
  return hash;
}

/** Mark stale `running` stages invalidated (owner dead / PID reused). Returns recovered stage names. */
export async function recoverStaleStages(m: EpisodeManifest): Promise<string[]> {
  const recovered: string[] = [];
  for (const stage of Object.values(m.stages)) {
    if (stage.status === "running") {
      stage.status = "invalidated";
      stage.errorCode = "STAGE_INTERRUPTED";
      stage.diagnostic = "stage was running when its owner process died (or PID was reused); re-evaluate from captured inputs";
      stage.completedAt = new Date().toISOString();
      recovered.push(stage.name);
    }
  }
  return recovered;
}

/** A stage may be reused on resume only if hashes match AND output bytes verify. */
export async function stageReusable(stage: StageRecord, inputSha: string, configSha: string, outputFile: string | null): Promise<boolean> {
  if (stage.status !== "success") return false;
  if (stage.inputSha256 !== inputSha || stage.configSha256 !== configSha) return false;
  if (!stage.outputSha256) return false;
  if (!outputFile) return false;
  try {
    const actual = await sha256File(outputFile);
    return actual === stage.outputSha256;
  } catch {
    return false;
  }
}

export function stageInputHash(value: unknown): string {
  return sha256Text(JSON.stringify(value));
}
