/**
 * ZERO & INFINITY podcast contracts (Specification V2.4.2 §17).
 * Stable shapes shared by every stage; keep additive.
 */
import type { GroqCompletion } from "../../groq.js";

export type Platform = "youtube" | "instagram";
export type ScriptMode = "faithful" | "commentary";
export type CleanupStatus = "pending" | "verified" | "failed" | "acknowledged_retained";
export type TemplateStatus = "production_ready" | "test_placeholder" | "missing";
export type CaptionOrigin = "captions-manual" | "captions-auto" | "captions-translated" | "whisper";
export type CaptionTrackKind = "manual" | "automatic" | "translated" | "unknown";
export type DetectedLanguage = "hi" | "en" | "mixed" | "uncertain";
export type SupportClass =
  | "direct_support"
  | "reasonable_paraphrase"
  | "unsupported_inference"
  | "editorial_new_example"
  | "uncertain";

export type PodcastErrorCode =
  | "URL_REJECTED"
  | "DESTINATION_REJECTED"
  | "SOURCE_IDENTITY_UNVERIFIED"
  | "SOURCE_UNAVAILABLE"
  | "INSTA_ACCESS_BLOCKED"
  | "YTDLP_NOT_FOUND"
  | "CAPTIONS_UNSUITABLE"
  | "TRANSCRIPTION_FAILED"
  | "AMBIGUOUS_CATEGORY"
  | "SCRIPT_EVIDENCE_FAILED"
  | "LLM_RESPONSE_INVALID"
  | "TTS_FAILED"
  | "VOICE_NOT_APPROVED"
  | "TEMPLATE_NOT_FOUND"
  | "TEMPLATE_PLACEHOLDER_NOT_READY"
  | "RENDER_FAILED"
  | "OUTPUT_VALIDATION_FAILED"
  | "CREDENTIAL_AUDIT_FAILED"
  | "CLEANUP_FAILED"
  | "PODCAST_LOCK_HELD"
  | "STAGE_INTERRUPTED"
  | "CONFIG_INVALID"
  | "RATE_LIMITED";

export type TranscriptSegment = { id: string; start: number; end: number; text: string };

export type CaptionTrack = {
  id: string;
  language: string;
  kind: CaptionTrackKind;
  formats: Array<{ ext: string; url?: string }>;
  isOriginalLanguage: boolean | "unknown";
};

export type SourceIdentityResult = {
  verified: boolean;
  platform: Platform;
  probedChannelId: string | null;
  probedUploaderId: string | null;
  probedHandle: string | null;
  matchedEntryId: string | null;
  matchedFields: string[];
  registryVersion: number | null;
  registrySha256: string | null;
  reason: string;
};

export type SourceProbe = {
  platform: Platform;
  sourceId: string;
  webpageUrl: string;
  title: string;
  durationSeconds: number;
  channelId: string | null;
  uploaderId: string | null;
  uploader: string | null;
  channel: string | null;
  formats: Array<Record<string, unknown>>;
  manifestUrls: string[];
  captionTracks: CaptionTrack[];
  raw: Record<string, unknown>;
};

export type Transcript = {
  sourceId: string;
  language: string;
  segments: TranscriptSegment[];
  provenance: CaptionOrigin;
  quality: Record<string, unknown>;
  sourceIdentity: SourceIdentityResult;
  captionTrack: CaptionTrack | null;
  model?: string;
  sha256?: string;
};

export type Understanding = {
  category: string;
  subtheme: string;
  primary_argument: string;
  daily_life_context?: string;
  underlying_assumption?: string;
  reasoning: string[];
  examples: string[];
  scripture_references: string[];
  closing_insight: string;
  confidence: number;
  scores: Record<string, number>;
  categoryOverride: string | null;
};

export type Claim = {
  text: string;
  type: "argument" | "example" | "scripture" | "conclusion" | string;
  segmentIds: string[];
  anchorPhrases: string[];
  supportClass?: SupportClass;
  illustrative?: boolean;
};

export type ScriptResult = {
  mode: ScriptMode;
  category: string;
  title: string;
  script: string;
  claims: Claim[];
  estimatedDurationSeconds: number;
  evidenceStatus: string;
  sha256?: string;
};

export type RightsRecord = {
  source_identity_verified: boolean;
  source_identity_match: SourceIdentityResult | null;
  source_url: string;
  source_platform: string;
  source_creator: string;
  source_title: string;
  script_mode: ScriptMode;
  source_permission_status: "unknown" | "verified" | "denied";
  publishing_rights_verified: boolean;
  publication_approved: boolean;
  music_rights_status: "unknown" | "confirmed" | "denied";
  template_status: TemplateStatus;
  voice_approved: boolean;
  cleanup_status: CleanupStatus;
  final_output_validated: boolean;
  manifest_persisted: boolean;
  package_complete: boolean;
  render_ready: boolean;
  publication_cleared: boolean;
};

export type StageState = "pending" | "running" | "success" | "failed" | "skipped" | "invalidated";

export type StageRecord = {
  name: string;
  status: StageState;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  inputSha256: string | null;
  outputSha256: string | null;
  configSha256: string | null;
  errorCode: string | null;
  diagnostic: string | null;
};

export type LockOwner = {
  runId: string;
  pid: number;
  processStartedAt: string;
  bootId: string | null;
  hostname: string;
  acquiredAt: string;
};

export type EpisodeManifest = {
  version: 1;
  episodeId: string;
  runId: string;
  createdAt: string;
  updatedAt: string;
  sourceUrl: string;
  platform: Platform | null;
  stages: Record<string, StageRecord>;
  rights: RightsRecord;
  provenance: Record<string, unknown>;
  artifacts: Record<string, string>;
  lock: LockOwner | null;
};

export type LlmCall = (
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  options?: { maxTokens?: number; temperature?: number }
) => Promise<GroqCompletion>;

export type PodcastConfig = {
  version: number;
  input: { allowed_platforms: Platform[]; max_url_length: number };
  source_identity: { registry_file: string; fail_closed_when_unmatched: boolean };
  network: { enforcement: string; enforcement_mechanism: string | null; reject_non_public_destinations: boolean };
  retries: { max_attempts: number; max_retry_wait_seconds: number };
  classification: { minimum_score: number; minimum_margin: number };
  captions: {
    minimum_words: number;
    minimum_coverage: number;
    minimum_quality: number;
    duplicate_ratio_limit: number;
    metric_version: string;
    thresholds_provisional_until_benchmark: boolean;
  };
  transcription: {
    default_model: string;
    default_compute_type: string;
    vad: boolean;
    chunk_seconds: number;
    chunk_overlap_seconds_candidate: number;
  };
  script: { default_mode: ScriptMode; mode_cli_override_allowed: boolean; target_seconds: number; maximum_seconds: number };
  templates: { require_production_ready_for_render_ready: boolean };
  voice: { profile_id: string; reference_path: string | null; approved: boolean };
  evidence: { max_false_acceptance_rate: number | null };
  video: { width: number; height: number; fps: number; codec: string; audio_codec: string };
  audio: { sample_rate: number; target_lufs: number; maximum_true_peak_db: number };
};

export type RegistryEntry = {
  entryId: string;
  platform: Platform;
  channelId?: string;
  accountId?: string;
  handle?: string;
  displayNames?: string[];
  aliases?: string[];
  urlPatterns?: string[];
};

export type SourceRegistry = {
  version: number;
  sha256: string;
  filePath: string;
  entries: RegistryEntry[];
};
