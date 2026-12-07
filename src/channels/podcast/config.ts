import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { PodcastError } from "./errors.js";
import type { PodcastConfig, RegistryEntry, SourceRegistry } from "./types.js";

export function defaultConfig(): PodcastConfig {
  return {
    version: 1,
    input: { allowed_platforms: ["youtube", "instagram"], max_url_length: 2048 },
    source_identity: { registry_file: "config/podcast-sources.json", fail_closed_when_unmatched: true },
    network: { enforcement: "connection_time", enforcement_mechanism: null, reject_non_public_destinations: true },
    retries: { max_attempts: 3, max_retry_wait_seconds: 30 },
    classification: { minimum_score: 0.6, minimum_margin: 0.12 },
    captions: {
      minimum_words: 10,
      minimum_coverage: 0.8,
      minimum_quality: 0.75,
      duplicate_ratio_limit: 0.3,
      metric_version: "7.4-provisional",
      thresholds_provisional_until_benchmark: true,
    },
    transcription: { default_model: "small", default_compute_type: "float16", vad: true, chunk_seconds: 45, chunk_overlap_seconds_candidate: 3 },
    script: { default_mode: "faithful", mode_cli_override_allowed: true, target_seconds: 110, maximum_seconds: 125 },
    templates: { require_production_ready_for_render_ready: true },
    voice: { profile_id: "podcast-narrator-unapproved", reference_path: null, approved: false },
    evidence: { max_false_acceptance_rate: null },
    video: { width: 1080, height: 1920, fps: 30, codec: "h264", audio_codec: "aac" },
    audio: { sample_rate: 48000, target_lufs: -14, maximum_true_peak_db: -1 },
  };
}

const num = (v: unknown, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? v : dflt);
const bool = (v: unknown, dflt: boolean) => (typeof v === "boolean" ? v : dflt);
const str = (v: unknown, dflt: string) => (typeof v === "string" && v ? v : dflt);

/** Validate + normalise an unknown config object. Throws CONFIG_INVALID listing every problem. */
export function validateConfig(raw: unknown): PodcastConfig {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new PodcastError("CONFIG_INVALID", "podcast config must be a JSON object");
  }
  const r = raw as Record<string, any>;
  const d = defaultConfig();
  const cfg: PodcastConfig = {
    version: num(r.version, d.version),
    input: {
      allowed_platforms: (Array.isArray(r.input?.allowed_platforms) ? r.input.allowed_platforms.filter((p: unknown) => p === "youtube" || p === "instagram") : d.input.allowed_platforms) as PodcastConfig["input"]["allowed_platforms"],
      max_url_length: num(r.input?.max_url_length, d.input.max_url_length),
    },
    source_identity: {
      registry_file: str(r.source_identity?.registry_file, d.source_identity.registry_file),
      fail_closed_when_unmatched: bool(r.source_identity?.fail_closed_when_unmatched, true),
    },
    network: {
      enforcement: str(r.network?.enforcement, d.network.enforcement),
      enforcement_mechanism: typeof r.network?.enforcement_mechanism === "string" ? r.network.enforcement_mechanism : null,
      reject_non_public_destinations: bool(r.network?.reject_non_public_destinations, true),
    },
    retries: {
      max_attempts: Math.min(3, Math.max(1, Math.round(num(r.retries?.max_attempts, d.retries.max_attempts)))),
      max_retry_wait_seconds: num(r.retries?.max_retry_wait_seconds, d.retries.max_retry_wait_seconds),
    },
    classification: {
      minimum_score: num(r.classification?.minimum_score, d.classification.minimum_score),
      minimum_margin: num(r.classification?.minimum_margin, d.classification.minimum_margin),
    },
    captions: {
      minimum_words: num(r.captions?.minimum_words, d.captions.minimum_words),
      minimum_coverage: num(r.captions?.minimum_coverage, d.captions.minimum_coverage),
      minimum_quality: num(r.captions?.minimum_quality, d.captions.minimum_quality),
      duplicate_ratio_limit: num(r.captions?.duplicate_ratio_limit, d.captions.duplicate_ratio_limit),
      metric_version: str(r.captions?.metric_version, d.captions.metric_version),
      thresholds_provisional_until_benchmark: bool(r.captions?.thresholds_provisional_until_benchmark, true),
    },
    transcription: {
      default_model: str(r.transcription?.default_model, d.transcription.default_model),
      default_compute_type: str(r.transcription?.default_compute_type, d.transcription.default_compute_type),
      vad: bool(r.transcription?.vad, true),
      chunk_seconds: num(r.transcription?.chunk_seconds, d.transcription.chunk_seconds),
      chunk_overlap_seconds_candidate: num(r.transcription?.chunk_overlap_seconds_candidate, d.transcription.chunk_overlap_seconds_candidate),
    },
    script: {
      default_mode: r.script?.default_mode === "commentary" ? "commentary" : "faithful",
      mode_cli_override_allowed: bool(r.script?.mode_cli_override_allowed, true),
      target_seconds: num(r.script?.target_seconds, d.script.target_seconds),
      maximum_seconds: num(r.script?.maximum_seconds, d.script.maximum_seconds),
    },
    templates: { require_production_ready_for_render_ready: bool(r.templates?.require_production_ready_for_render_ready, true) },
    voice: {
      profile_id: str(r.voice?.profile_id, d.voice.profile_id),
      reference_path: typeof r.voice?.reference_path === "string" ? r.voice.reference_path : null,
      approved: bool(r.voice?.approved, false),
    },
    evidence: {
      max_false_acceptance_rate:
        typeof r.evidence?.max_false_acceptance_rate === "number" && Number.isFinite(r.evidence.max_false_acceptance_rate)
          ? Math.min(1, Math.max(0, r.evidence.max_false_acceptance_rate))
          : null,
    },
    video: {
      width: num(r.video?.width, d.video.width),
      height: num(r.video?.height, d.video.height),
      fps: num(r.video?.fps, d.video.fps),
      codec: str(r.video?.codec, d.video.codec),
      audio_codec: str(r.video?.audio_codec, d.video.audio_codec),
    },
    audio: {
      sample_rate: num(r.audio?.sample_rate, d.audio.sample_rate),
      target_lufs: num(r.audio?.target_lufs, d.audio.target_lufs),
      maximum_true_peak_db: num(r.audio?.maximum_true_peak_db, d.audio.maximum_true_peak_db),
    },
  };
  if (cfg.input.allowed_platforms.length === 0) errors.push("input.allowed_platforms must name youtube and/or instagram");
  if (cfg.input.max_url_length < 100) errors.push("input.max_url_length implausibly small");
  if (cfg.script.maximum_seconds < cfg.script.target_seconds) errors.push("script.maximum_seconds < target_seconds");
  if (cfg.video.width !== 1080 || cfg.video.height !== 1920 || cfg.video.fps !== 30) errors.push("video must be locked 1080x1920@30");
  if (cfg.captions.minimum_coverage < 0 || cfg.captions.minimum_coverage > 1) errors.push("captions.minimum_coverage out of range");
  if (cfg.classification.minimum_score < 0 || cfg.classification.minimum_score > 1) errors.push("classification.minimum_score out of range");
  if (cfg.classification.minimum_margin < 0 || cfg.classification.minimum_margin > 1) errors.push("classification.minimum_margin out of range");
  if (errors.length) throw new PodcastError("CONFIG_INVALID", `podcast config invalid: ${errors.join("; ")}`, errors.join("; "));
  return cfg;
}

export function loadPodcastConfig(filePath?: string): PodcastConfig {
  const p = filePath ?? path.join(process.cwd(), "config", "podcast.config.json");
  let raw: string;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch {
    return defaultConfig();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new PodcastError("CONFIG_INVALID", `podcast config unreadable (${p}): ${e instanceof Error ? e.message : String(e)}`);
  }
  return validateConfig(parsed);
}

export function configSha256(cfg: PodcastConfig): string {
  return createHash("sha256").update(JSON.stringify(cfg)).digest("hex");
}

/** Load + validate the approved-source registry. Missing file = empty registry (fails closed per source). */
export function loadSourceRegistry(filePath?: string): SourceRegistry {
  const p = filePath ?? path.join(process.cwd(), "config", "podcast-sources.json");
  let raw: string;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch {
    return { version: 0, sha256: createHash("sha256").update("missing").digest("hex"), filePath: p, entries: [] };
  }
  const sha256 = createHash("sha256").update(raw).digest("hex");
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new PodcastError("CONFIG_INVALID", `source registry unreadable (${p}): ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.entries)) {
    throw new PodcastError("CONFIG_INVALID", "source registry must have an `entries` array");
  }
  const entries: RegistryEntry[] = [];
  const errors: string[] = [];
  parsed.entries.forEach((e: any, i: number) => {
    if (!e || typeof e !== "object") { errors.push(`entries[${i}] not an object`); return; }
    if (e.platform !== "youtube" && e.platform !== "instagram") { errors.push(`entries[${i}].platform invalid`); return; }
    if (typeof e.entryId !== "string" || !e.entryId) { errors.push(`entries[${i}].entryId missing`); return; }
    entries.push({
      entryId: e.entryId,
      platform: e.platform,
      channelId: typeof e.channelId === "string" ? e.channelId : undefined,
      accountId: typeof e.accountId === "string" ? e.accountId : undefined,
      handle: typeof e.handle === "string" ? e.handle : undefined,
      displayNames: Array.isArray(e.displayNames) ? e.displayNames.filter((x: unknown) => typeof x === "string") : undefined,
      aliases: Array.isArray(e.aliases) ? e.aliases.filter((x: unknown) => typeof x === "string") : undefined,
      urlPatterns: Array.isArray(e.urlPatterns) ? e.urlPatterns.filter((x: unknown) => typeof x === "string") : undefined,
    });
  });
  if (errors.length) throw new PodcastError("CONFIG_INVALID", `source registry invalid: ${errors.join("; ")}`, errors.join("; "));
  return { version: typeof parsed.version === "number" ? parsed.version : 0, sha256, filePath: p, entries };
}
