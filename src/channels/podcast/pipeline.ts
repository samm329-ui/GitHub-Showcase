/**
 * End-to-end podcast orchestrator (Spec §18 Phase 6).
 * URL → Probe → Identity → Captions/Quality → Audio → Transcribe →
 * Validate → Cleanup → Understand → Classify → Script → Evidence →
 * Voice → Master → Template → Render → Validate → Package → Readiness.
 * All external systems are injectable for deterministic offline tests.
 */
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PodcastError } from "./errors.js";
import { scoreCaptions, type CaptionScore } from "./caption-quality.js";
import { SourceExtractor, parseSubtitles, attemptCleanup } from "./extract.js";
import { assessClassAInventory } from "./class-a.js";
import {
  PodcastHistory, acquireLock, applyReadiness, blankRights, blankStages,
  episodeDirName, persistCoreManifest, persistFinalManifest, readManifest, recoverStaleStages,
  releaseLock, sha256File, sha256Text, stageInputHash, stageReusable, writeManifest,
} from "./manifest.js";
import { configSha256 as cfgHashFn, loadPodcastConfig, loadSourceRegistry } from "./config.js";
import type { PodcastConfig, StageRecord } from "./types.js";
import { verifyCreatorIdentity, assertIdentityVerified, validateSourceUrl } from "./security.js";
import { transcribeAudio, normalizeTranscriptText } from "./transcribe.js";
import { understandTranscript } from "./understand.js";
import { generateScript, sha256Text as scriptHash } from "./script.js";
import { checkEvidence, type CheckedClaim } from "./evidence.js";
import { masterAudio, measureMixedLoudness, synthesizeNarration, type VoiceDeps } from "./voice.js";
import { resolveTemplate, validateTemplateAssets } from "./templates.js";
import { renderEpisode, validateRendered } from "./render.js";
import type {
  EpisodeManifest,
  LlmCall,
  Platform,
  ScriptMode,
  Transcript,
  Understanding,
} from "./types.js";

export type PipelineDeps = {
  config?: PodcastConfig;
  llm?: LlmCall;
  extractor?: SourceExtractor;
  transcribeFn?: typeof transcribeAudio;
  synthesizeFn?: typeof synthesizeNarration;
  masterFn?: typeof masterAudio;
  renderFn?: typeof renderEpisode;
  voiceDeps?: VoiceDeps;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  assetsRoot?: string;
  outputRoot?: string;
  dbPath?: string;
  registryPath?: string;
  configPath?: string;
};

export type PipelineResult = {
  episodeId: string;
  episodeDir: string;
  manifest: EpisodeManifest;
  mp4Path: string | null;
  renderReady: boolean;
  publicationCleared: boolean;
};

type LogFn = (line: string) => void;

function stageStart(m: EpisodeManifest, name: string): StageRecord {
  const s = m.stages[name] ?? blankStages()[name]!;
  s.status = "running";
  s.startedAt = new Date().toISOString();
  s.completedAt = null;
  s.errorCode = null;
  s.diagnostic = null;
  m.stages[name] = s;
  return s;
}
function stageDone(m: EpisodeManifest, name: string, outputSha: string | null, inputSha: string | null, cfgSha: string | null) {
  const s = m.stages[name]!;
  s.status = "success";
  s.completedAt = new Date().toISOString();
  s.durationMs = s.startedAt ? Date.now() - new Date(s.startedAt).getTime() : null;
  s.outputSha256 = outputSha;
  s.inputSha256 = inputSha;
  s.configSha256 = cfgSha;
}
function stageFail(m: EpisodeManifest, name: string, e: unknown) {
  const s = m.stages[name]!;
  s.status = "failed";
  s.completedAt = new Date().toISOString();
  s.durationMs = s.startedAt ? Date.now() - new Date(s.startedAt).getTime() : null;
  s.errorCode = e instanceof PodcastError ? e.code : "RENDER_FAILED";
  s.diagnostic = e instanceof Error ? e.message : String(e);
}

async function shaIfExists(file: string | null): Promise<string | null> {
  if (!file) return null;
  try { return await sha256File(file); } catch { return null; }
}

export async function runPodcast(inputUrl: string, opts: {
  categoryOverride?: string | null;
  scriptModeOverride?: ScriptMode | null;
  resumeEpisodeId?: string | null;
  acknowledgeRetained?: boolean;
  deps?: PipelineDeps;
  log?: LogFn;
} = {}): Promise<PipelineResult> {
  const deps = opts.deps ?? {};
  const log = opts.log ?? ((l: string) => console.log(l));
  const cfg = deps.config ?? loadPodcastConfig(deps.configPath);
  const cfgSha = cfgHashFn(cfg);
  const registry = loadSourceRegistry(deps.registryPath ?? path.join(process.cwd(), cfg.source_identity.registry_file));
  const outputRoot = deps.outputRoot ?? path.join(process.cwd(), "output", "podcast");
  const dbPath = deps.dbPath ?? path.join(process.cwd(), "db", "podcast-history.db");
  await fs.mkdir(outputRoot, { recursive: true });
  await fs.mkdir(path.dirname(dbPath), { recursive: true });

  const validated = validateSourceUrl(inputUrl, cfg.input.max_url_length);
  if (!cfg.input.allowed_platforms.includes(validated.platform)) {
    throw new PodcastError("URL_REJECTED", `platform ${validated.platform} not enabled in config`);
  }
  const platform: Platform = validated.platform;
  const scriptMode: ScriptMode = opts.scriptModeOverride && cfg.script.mode_cli_override_allowed ? opts.scriptModeOverride : cfg.script.default_mode;

  const runId = randomUUID();
  const history = new PodcastHistory(dbPath);
  let episodeId: string;
  let episodeDir: string;
  let manifest: EpisodeManifest;
  const lockFile = path.join(outputRoot, ".podcast.lock");
  const owner = await acquireLock(lockFile, runId);
  let closeProxy: (() => Promise<void>) | null = null;
  try {
    if (opts.resumeEpisodeId) {
      episodeId = opts.resumeEpisodeId;
      episodeDir = path.join(outputRoot, episodeDirName(episodeId));
      const existing = await readManifest(episodeDir);
      if (!existing) throw new PodcastError("SOURCE_UNAVAILABLE", `cannot resume: no manifest for ${episodeId}`, episodeDir);
      manifest = existing;
      manifest.runId = runId;
      manifest.lock = owner;
      const recovered = await recoverStaleStages(manifest);
      if (recovered.length) log(`  resume: recovered interrupted stages ${recovered.join(", ")}`);
      manifest.rights.cleanup_status = manifest.rights.cleanup_status ?? "pending";
    } else {
      const allocated = history.allocate(new Date().getFullYear(), runId);
      episodeId = allocated.episodeId;
      episodeDir = path.join(outputRoot, episodeDirName(episodeId));
      await fs.mkdir(episodeDir, { recursive: true });
      const now = new Date().toISOString();
      manifest = {
        version: 1,
        episodeId,
        runId,
        createdAt: now,
        updatedAt: now,
        sourceUrl: inputUrl,
        platform,
        stages: blankStages(),
        rights: blankRights({ source_url: inputUrl, source_platform: platform, script_mode: scriptMode }),
        provenance: { configSha256: cfgSha, registryVersion: registry.version, registrySha256: registry.sha256 },
        artifacts: {},
        lock: owner,
      };
      history.update(episodeId, { status: "allocated", sourceUrl: inputUrl, platform, scriptMode, manifestPath: path.join(episodeDir, "manifest.json") });
      await writeManifest(manifest, episodeDir);
    }

    const persist = async () => { await writeManifest(manifest, episodeDir).catch(() => undefined); };
    const tempDir = path.join(episodeDir, ".tmp");
    await fs.mkdir(tempDir, { recursive: true });
    const extractor = deps.extractor ?? new SourceExtractor();
    const llm = deps.llm;

    // ------------------------------------------------------------ probe + identity
    let probed: Awaited<ReturnType<typeof extractor.probe>> | null = null;
    let probe = manifest.provenance.probe as Record<string, unknown> | undefined;
    const probeInputSha = stageInputHash({ url: inputUrl });
    // Resume deliberately re-probes (cheap metadata) and re-verifies identity;
    // expensive stages (transcript/script/voice/render) are the reused ones.
    if (!probed) {
      stageStart(manifest, "probe");
      try {
        probed = await extractor.probe(inputUrl);
        closeProxy = probed.close;
        probe = probed.probe as unknown as Record<string, unknown>;
        manifest.provenance.probe = { id: probed.probe.sourceId, title: probed.probe.title, durationSeconds: probed.probe.durationSeconds, channelId: probed.probe.channelId, uploaderId: probed.probe.uploaderId, webpageUrl: probed.probe.webpageUrl, captionTrackCount: probed.probe.captionTracks.length, manifestCount: probed.probe.manifestUrls.length };
        manifest.rights.source_title = probed.probe.title;
        manifest.rights.source_creator = probed.probe.uploader ?? probed.probe.channel ?? "";
        const probeJsonPath = path.join(episodeDir, "probe.json");
        await fs.writeFile(probeJsonPath, JSON.stringify(probed.probe.raw, null, 2), "utf8").catch(() => undefined);
        manifest.artifacts.probeJson = probeJsonPath;
        stageDone(manifest, "probe", await shaIfExists(probeJsonPath), probeInputSha, cfgSha);
      } catch (e) {
        stageFail(manifest, "probe", e);
        await persist();
        throw e;
      }
      // identity gate — before captions or audio
      stageStart(manifest, "identity");
      try {
        const identity = verifyCreatorIdentity(probed.probe, registry);
        manifest.rights.source_identity_match = identity;
        manifest.rights.source_identity_verified = identity.verified;
        manifest.provenance.sourceIdentity = identity as unknown as Record<string, unknown>;
        assertIdentityVerified(identity);
        manifest.rights.source_creator = probed.probe.uploader ?? probed.probe.channel ?? identity.matchedEntryId ?? "";
        stageDone(manifest, "identity", sha256Text(JSON.stringify(identity)), probeInputSha, cfgSha);
      } catch (e) {
        stageFail(manifest, "identity", e);
        await persist();
        throw e;
      }
    }

    const probeObj = probed!.probe;
    const proxy = probed!.proxy;

    // ------------------------------------------------------------ captions or transcribe
    let transcript: Transcript;
    let captionScore: CaptionScore | null = null;
    let tempMedia: string[] = [];
    let wavPath: string | null = null;

    const captionStageReusable = async (): Promise<boolean> => {
      if (!opts.resumeEpisodeId) return false;
      const tFile = manifest.artifacts.transcriptJson ? path.join(episodeDir, path.basename(manifest.artifacts.transcriptJson)) : null;
      const st = manifest.stages.caption_quality;
      return Boolean(tFile && st && (await stageReusable(st, stageInputHash({ url: inputUrl }), cfgSha, tFile)));
    };

    if (await captionStageReusable()) {
      const tFile = path.join(episodeDir, path.basename(manifest.artifacts.transcriptJson!));
      const data = JSON.parse(await fs.readFile(tFile, "utf8")) as Transcript;
      transcript = restoreTranscript(data);
      log("  resume: reusing validated transcript");
    } else {
      stageStart(manifest, "captions");
      // Choose tracks: original-language (hi/en) manual first, then auto, translated last
      const tracks = [...probeObj.captionTracks].sort((a, b) => {
        const rank = (k: string) => (k === "manual" ? 0 : k === "automatic" ? 1 : k === "translated" ? 2 : 3);
        return rank(a.kind) - rank(b.kind);
      });
      let chosenSegments: ReturnType<typeof parseSubtitles> | null = null;
      let chosenTrack: (typeof tracks)[number] | null = null;
      let chosenOrigin: Transcript["provenance"] = "captions-auto";
      for (const track of tracks) {
        try {
          const files = await extractor.downloadCaptions(probeObj, proxy, path.join(tempDir, `caps-${track.kind}-${track.id.replace(/[^a-z0-9-]/gi, "_")}`), track);
          const content = await fs.readFile(files[0]!.file, "utf8");
          const segs = parseSubtitles(content);
          if (!segs.length) continue;
          chosenSegments = segs;
          chosenTrack = track;
          chosenOrigin = track.kind === "manual" ? "captions-manual" : track.kind === "translated" ? "captions-translated" : "captions-auto";
          break;
        } catch {
          continue;
        }
      }
      stageDone(manifest, "captions", chosenSegments ? sha256Text(JSON.stringify(chosenSegments)) : null, probeInputSha, cfgSha);

      stageStart(manifest, "caption_quality");
      if (chosenSegments && chosenTrack) {
        const segs: Transcript["segments"] = chosenSegments.map((s, i) => ({ id: `seg-${String(i + 1).padStart(4, "0")}`, start: s.start, end: s.end, text: s.text }));
        captionScore = scoreCaptions({
          segments: segs,
          durationSeconds: probeObj.durationSeconds,
          speechIntervals: null, // caption-first: duration-proxy basis (recorded)
          trackKind: chosenTrack.kind,
          trackLanguage: chosenTrack.language,
          minimumCoverage: cfg.captions.minimum_coverage,
          minimumQuality: cfg.captions.minimum_quality,
          duplicateRatioLimit: cfg.captions.duplicate_ratio_limit,
          minimumWords: cfg.captions.minimum_words,
        });
        manifest.provenance.captionScore = captionScore as unknown as Record<string, unknown>;
        manifest.provenance.captionTrack = chosenTrack as unknown as Record<string, unknown>;
        if (captionScore.suitable) {
          transcript = {
            sourceId: probeObj.sourceId,
            language: captionScore.detectedLanguage === "uncertain" ? (chosenTrack.language || "unknown") : captionScore.detectedLanguage,
            segments: segs,
            provenance: chosenOrigin,
            quality: captionScore as unknown as Record<string, unknown>,
            sourceIdentity: manifest.rights.source_identity_match!,
            captionTrack: chosenTrack,
          };
          stageDone(manifest, "caption_quality", sha256Text(JSON.stringify(segs)), probeInputSha, cfgSha);
        } else {
          log(`  captions unsuitable (${captionScore.hardFailures.join(", ")}) — transcribing`);
          transcript = await transcribeFromAudio();
          stageDone(manifest, "caption_quality", null, probeInputSha, cfgSha);
        }
      } else {
        log("  no usable captions — transcribing");
        transcript = await transcribeFromAudio();
        stageDone(manifest, "caption_quality", null, probeInputSha, cfgSha);
      }
    }

    async function transcribeFromAudio(): Promise<Transcript> {
      stageStart(manifest, "audio_extract");
      const audio = await extractor.extractAudioWav(probeObj, proxy, path.join(tempDir, "audio"));
      wavPath = audio.wavPath;
      tempMedia = [audio.sourceMediaPath, audio.wavPath];
      manifest.artifacts.tempMedia = audio.sourceMediaPath;
      stageDone(manifest, "audio_extract", await shaIfExists(audio.wavPath), probeInputSha, cfgSha);

      stageStart(manifest, "transcribe");
      const transcribeFn = deps.transcribeFn ?? transcribeAudio;
      const result = await transcribeFn(audio.wavPath, path.join(tempDir, "whisper"), {
        model: cfg.transcription.default_model,
        compute: cfg.transcription.default_compute_type,
        chunkSeconds: cfg.transcription.chunk_seconds,
        overlapSeconds: cfg.transcription.chunk_overlap_seconds_candidate,
        vad: cfg.transcription.vad,
      });
      const normalized = result.segments.map(s => ({ ...s, text: normalizeTranscriptText(s.text) }));
      stageDone(manifest, "transcribe", result.sha256, await shaIfExists(audio.wavPath), cfgSha);
      manifest.provenance.transcription = { model: cfg.transcription.default_model, compute: cfg.transcription.default_compute_type, diagnostics: result.diagnostics, rawWarnings: (result.raw.warnings as string[] | undefined) ?? [] };

      stageStart(manifest, "transcript_validate");
      const wordCount = normalized.reduce((n, s) => n + (s.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0);
      if (wordCount < cfg.captions.minimum_words) {
        const e = new PodcastError("TRANSCRIPTION_FAILED", `transcript has only ${wordCount} words`, `minimum ${cfg.captions.minimum_words}`);
        stageFail(manifest, "transcript_validate", e);
        await persist();
        throw e;
      }
      const tr: Transcript = {
        sourceId: probeObj.sourceId,
        language: String((result.raw.languages as any[])?.[0]?.language ?? "unknown"),
        segments: normalized,
        provenance: "whisper",
        quality: { wordCount, diagnostics: result.diagnostics },
        sourceIdentity: manifest.rights.source_identity_match!,
        captionTrack: null,
        model: cfg.transcription.default_model,
        sha256: result.sha256,
      };
      stageDone(manifest, "transcript_validate", result.sha256, result.sha256, cfgSha);
      return tr;
    }

    // Cleanup after validated transcript (Spec §9.2/§9.3)
    stageStart(manifest, "cleanup");
    try {
      const cleanupPaths = tempMedia.length ? tempMedia : manifest.artifacts.tempMedia ? [manifest.artifacts.tempMedia as string] : [];
      if (cleanupPaths.length) {
        const cleaned = await attemptCleanup(cleanupPaths);
        if (cleaned.status === "failed") {
          manifest.rights.cleanup_status = opts.acknowledgeRetained ? "acknowledged_retained" : "failed";
          if (opts.acknowledgeRetained) {
            manifest.provenance.cleanupFailures = cleaned.failures;
          }
          const e = new PodcastError("CLEANUP_FAILED", `failed to delete temp media: ${cleaned.failures.join(", ")}`, cleaned.failures.join(","));
          stageDone(manifest, "cleanup", null, null, cfgSha);
          manifest.stages.cleanup!.diagnostic = e.message;
          manifest.stages.cleanup!.errorCode = "CLEANUP_FAILED";
          // cleanup failure does not abort processing, but blocks readiness (§13.1)
        } else {
          manifest.rights.cleanup_status = "verified";
          stageDone(manifest, "cleanup", null, null, cfgSha);
        }
      } else {
        // Caption-first path: no media downloaded — vacuously verified.
        manifest.rights.cleanup_status = "verified";
        stageDone(manifest, "cleanup", null, null, cfgSha);
      }
    } catch (e) {
      manifest.rights.cleanup_status = "failed";
      stageFail(manifest, "cleanup", e);
    }
    // Persist validated transcript artifact (resume + cleanup independence)
    transcript.sha256 = transcript.sha256 ?? sha256Text(JSON.stringify(transcript.segments));
    const transcriptPath = path.join(episodeDir, "transcript.json");
    await fs.writeFile(transcriptPath, JSON.stringify(transcript, null, 2), "utf8");
    manifest.artifacts.transcriptJson = transcriptPath;
    // Resume verification hashes the artifact file itself (§14.4).
    if (manifest.stages.caption_quality?.status === "success") {
      manifest.stages.caption_quality.outputSha256 = await shaIfExists(transcriptPath);
    }
    if (manifest.stages.transcript_validate?.status === "success") {
      manifest.stages.transcript_validate.outputSha256 = await shaIfExists(transcriptPath);
    }
    await persist();

    // ------------------------------------------------------------ understand + classify
    let understanding: Understanding;
    stageStart(manifest, "understand");
    try {
      understanding = await understandTranscript(transcript, {
        llm,
        categoryOverride: opts.categoryOverride ?? null,
        minimumScore: cfg.classification.minimum_score,
        minimumMargin: cfg.classification.minimum_margin,
      });
      stageDone(manifest, "understand", sha256Text(JSON.stringify(understanding)), transcript.sha256, cfgSha);
      stageStart(manifest, "classify");
      stageDone(manifest, "classify", sha256Text(understanding.category), transcript.sha256, cfgSha);
      manifest.provenance.understanding = understanding as unknown as Record<string, unknown>;
    } catch (e) {
      if (!manifest.stages.understand?.errorCode) stageFail(manifest, "understand", e);
      if (manifest.stages.classify?.status === "pending") stageFail(manifest, "classify", e);
      await persist();
      throw e;
    }

    // ------------------------------------------------------------ script + evidence (one regen)
    stageStart(manifest, "script");
    let script = await generateScript({ mode: scriptMode, understanding, transcript, llm, targetSeconds: cfg.script.target_seconds, maximumSeconds: cfg.script.maximum_seconds });
    stageDone(manifest, "script", script.sha256 ?? null, transcript.sha256, cfgSha);

    stageStart(manifest, "evidence");
    let checked: Awaited<ReturnType<typeof checkEvidence>> = await checkEvidence(script, transcript, { llm });
    if (!checked.passed) {
      log(`  evidence failed (${checked.failing.length} claims) — one regeneration`);
      script = await generateScript({
        mode: scriptMode, understanding, transcript, llm,
        targetSeconds: cfg.script.target_seconds, maximumSeconds: cfg.script.maximum_seconds,
        failingClaims: checked.failing.map(c => c.text),
      });
      manifest.stages.script!.outputSha256 = script.sha256 ?? null;
      checked = await checkEvidence(script, transcript, { llm });
    }
    script.evidenceStatus = checked.passed ? "passed" : "failed";
    script.claims = checked.claims.map(c => ({ text: c.text, type: c.type, segmentIds: c.checkerSegmentIds.length ? c.checkerSegmentIds : c.segmentIds, anchorPhrases: c.anchorPhrases, supportClass: c.supportClass, illustrative: c.illustrative }));
    manifest.provenance.evidence = { passed: checked.passed, claims: checked.claims } as unknown as Record<string, unknown>;
    if (!checked.passed) {
      const e = new PodcastError("SCRIPT_EVIDENCE_FAILED", `${checked.failing.length} claim(s) unsupported/uncertain after one regeneration`, checked.failing.map(c => `${c.supportClass}: ${c.text}`).join(" | "));
      stageFail(manifest, "evidence", e);
      await persist();
      throw e;
    }
    stageDone(manifest, "evidence", script.sha256 ?? null, transcript.sha256, cfgSha);
    const scriptPath = path.join(episodeDir, "script.json");
    await fs.writeFile(scriptPath, JSON.stringify(script, null, 2), "utf8");
    manifest.artifacts.scriptJson = scriptPath;
    await persist();

    // ------------------------------------------------------------ voice (approval gate)
    stageStart(manifest, "voice");
    if (!cfg.voice.approved) {
      const e = new PodcastError("VOICE_NOT_APPROVED", `voice profile ${cfg.voice.profile_id} has no recorded operator listening approval (config.voice.approved=false)`, cfg.voice.profile_id);
      stageFail(manifest, "voice", e);
      await persist();
      throw e;
    }
    manifest.rights.voice_approved = true;
    const synth = deps.synthesizeFn ?? synthesizeNarration;
    let narration = await synth(script, path.join(tempDir, "voice"), { voiceProfileId: cfg.voice.profile_id, referencePath: cfg.voice.reference_path, runId, deps: deps.voiceDeps });
    // One tighten-and-resynthesize if over max duration (Spec §11.2)
    if (narration.durationSeconds > cfg.script.maximum_seconds) {
      log(`  narration ${narration.durationSeconds.toFixed(1)}s over max — tightening once`);
      script = await generateScript({ mode: scriptMode, understanding, transcript, llm, targetSeconds: cfg.script.target_seconds, maximumSeconds: cfg.script.maximum_seconds, tighten: true });
      const recheck = await checkEvidence(script, transcript, { llm });
      if (!recheck.passed) {
        stageFail(manifest, "evidence", new PodcastError("SCRIPT_EVIDENCE_FAILED", "tightened script failed evidence recheck"));
        await persist();
        throw new PodcastError("SCRIPT_EVIDENCE_FAILED", "tightened script failed evidence recheck");
      }
      script.evidenceStatus = "passed";
      narration = await synth(script, path.join(tempDir, "voice-tightened"), { voiceProfileId: cfg.voice.profile_id, referencePath: cfg.voice.reference_path, runId, deps: deps.voiceDeps });
      if (narration.durationSeconds > cfg.script.maximum_seconds) {
        const e = new PodcastError("TTS_FAILED", `narration ${narration.durationSeconds.toFixed(1)}s still exceeds ${cfg.script.maximum_seconds}s after one tighten`);
        stageFail(manifest, "voice", e);
        await persist();
        throw e;
      }
    }
    stageDone(manifest, "voice", await shaIfExists(narration.audioPath), script.sha256 ?? null, cfgSha);
    manifest.artifacts.narrationWav = narration.audioPath;
    manifest.provenance.voice = { profileId: cfg.voice.profile_id, durationSeconds: narration.durationSeconds, chunks: narration.chunks } as unknown as Record<string, unknown>;

    // ------------------------------------------------------------ mastering
    stageStart(manifest, "mastering");
    const masteredPath = path.join(tempDir, "narration-mastered.wav");
    await (deps.masterFn ?? masterAudio)(narration.audioPath, masteredPath, deps.voiceDeps);
    const loud = await measureMixedLoudness(masteredPath, deps.voiceDeps);
    manifest.provenance.mastering = { loudness: loud, targetLufs: cfg.audio.target_lufs } as unknown as Record<string, unknown>;
    if (loud && (loud.integrated > cfg.audio.target_lufs + 1 || loud.truePeak > cfg.audio.maximum_true_peak_db)) {
      log(`  mastering loudness off-target: ${loud.integrated} LUFS / ${loud.truePeak} dBTP (final mix re-measured at render validation)`);
    }
    stageDone(manifest, "mastering", await shaIfExists(masteredPath), await shaIfExists(narration.audioPath), cfgSha);
    manifest.artifacts.masteredWav = masteredPath;

    // ------------------------------------------------------------ template + render
    stageStart(manifest, "template");
    const tpl = await resolveTemplate(understanding.category, { assetsRoot: deps.assetsRoot, narrationSeconds: narration.durationSeconds });
    manifest.rights.template_status = tpl.status;
    const tplWarnings = await validateTemplateAssets(tpl, narration.durationSeconds);
    manifest.provenance.template = { dir: tpl.dir, status: tpl.status, resolvedFrom: tpl.resolvedFrom, warnings: tplWarnings } as unknown as Record<string, unknown>;
    stageDone(manifest, "template", sha256Text(JSON.stringify(tplWarnings)), cfgSha, cfgSha);

    stageStart(manifest, "render");
    const mp4Path = path.join(episodeDir, "episode.mp4");
    const renderFn = deps.renderFn ?? renderEpisode;
    const rendered = await renderFn({
      narrationPath: masteredPath,
      template: tpl,
      category: understanding.category,
      title: script.title,
      outMp4: mp4Path,
      narrationDurationSeconds: narration.durationSeconds,
    });
    manifest.artifacts.episodeMp4 = rendered.mp4Path;
    stageDone(manifest, "render", await shaIfExists(rendered.mp4Path), await shaIfExists(masteredPath), cfgSha);

    stageStart(manifest, "validate");
    manifest.rights.final_output_validated = rendered.validation.passed;
    manifest.provenance.renderValidation = rendered.validation as unknown as Record<string, unknown>;
    if (!rendered.validation.passed) {
      const failed = rendered.validation.checks.filter(c => !c.ok).map(c => `${c.name}: ${c.detail}`).join("; ");
      const e = new PodcastError("OUTPUT_VALIDATION_FAILED", `render validation failed: ${failed}`, failed);
      stageFail(manifest, "validate", e);
      await persist();
      throw e;
    }
    stageDone(manifest, "validate", await shaIfExists(rendered.mp4Path), null, cfgSha);

    // ------------------------------------------------------------ packaging: §13.1 persistence order
    stageStart(manifest, "package");
    const requiredArtifacts = [manifest.artifacts.transcriptJson, manifest.artifacts.scriptJson, rendered.mp4Path].filter(Boolean) as string[];
    let packageOk = true;
    for (const f of requiredArtifacts) {
      if (!existsSync(f)) packageOk = false;
    }
    manifest.provenance.packageArtifacts = requiredArtifacts.map(f => path.basename(f));
    if (!packageOk) {
      const e = new PodcastError("RENDER_FAILED", "episode package incomplete: required artifacts missing");
      stageFail(manifest, "package", e);
      await persist();
      throw e;
    }
    stageDone(manifest, "package", await shaIfExists(rendered.mp4Path), null, cfgSha);

    stageStart(manifest, "readiness");
    // Core manifest first (derived fields false), flags set only after verify:
    manifest.rights.manifest_persisted = false;
    manifest.rights.package_complete = false;
    // persistCoreManifest writes core, verifies, then sets flags in-memory
    await persistCoreManifest(manifest, episodeDir);
    // package_complete=true requires artifacts verified — re-verify now
    for (const f of requiredArtifacts) {
      if (!(await shaIfExists(f))) {
        manifest.rights.package_complete = false;
        const e = new PodcastError("RENDER_FAILED", `package artifact vanished before readiness: ${f}`);
        stageFail(manifest, "readiness", e);
        await writeManifest(manifest, episodeDir).catch(() => undefined);
        throw e;
      }
    }
    manifest.rights.package_complete = true;
    const finalHash = await persistFinalManifest(manifest, episodeDir);
    manifest.provenance.manifestSha256 = finalHash;
    stageDone(manifest, "readiness", finalHash, cfgSha, cfgSha);
    history.update(episodeId, {
      status: "completed",
      category: understanding.category,
      scriptMode,
      manifestPath: path.join(episodeDir, "manifest.json"),
      manifestSha256: finalHash,
      renderReady: manifest.rights.render_ready,
      publicationCleared: manifest.rights.publication_cleared,
      cleanupStatus: manifest.rights.cleanup_status,
      templateStatus: manifest.rights.template_status,
    });
    applyReadiness(manifest);
    return {
      episodeId,
      episodeDir,
      manifest,
      mp4Path: rendered.mp4Path,
      renderReady: manifest.rights.render_ready,
      publicationCleared: manifest.rights.publication_cleared,
    };
  } catch (e) {
    // Persist whatever stage state exists for resume/diagnosis.
    try { await writeManifest(manifest!, episodeDir!).catch(() => undefined); } catch { /* noop */ }
    try { if (episodeId!) history.update(episodeId!, { status: "failed" }); } catch { /* noop */ }
    throw e;
  } finally {
    if (closeProxy) await closeProxy().catch(() => undefined);
    void assessClassAInventory;
    await releaseLock(lockFile, runId).catch(() => undefined);
    try { history.close(); } catch { /* noop */ }
  }
}

function restoreTranscript(data: Transcript): Transcript {
  return {
    ...data,
    segments: data.segments.map((s, i) => ({ ...s, id: s.id || `seg-${String(i + 1).padStart(4, "0")}` })),
  };
}

export { assessClassAInventory };
