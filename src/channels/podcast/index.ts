import "../../load-env.js";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assessClassAInventory } from "./class-a.js";
import { loadPodcastConfig, loadSourceRegistry } from "./config.js";
import { PodcastError } from "./errors.js";
import { runPodcast } from "./pipeline.js";
import { validateSourceUrl } from "./security.js";
import type { ScriptMode } from "./types.js";

/**
 * ZERO & INFINITY podcast CLI.
 *   npm run start:podcast -- --input "https://www.youtube.com/watch?v=..."
 *   npm run start:podcast -- --input URL --script-mode commentary --category gita
 *   npm run start:podcast -- --resume BN-2026-001
 *   npm run start:podcast -- --validate-only
 */
function argValue(args: string[], name: string): string | null {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1]! : null;
}
function flag(args: string[], name: string): boolean {
  return args.includes(name);
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const cfg = loadPodcastConfig();
  const registryPath = path.join(process.cwd(), cfg.source_identity.registry_file);
  const registry = loadSourceRegistry(registryPath);

  if (flag(args, "--help") || flag(args, "-h") || args.length === 0) {
    console.log(
      [
        "ZERO & INFINITY podcast production",
        "",
        "  npm run start:podcast -- --input <YouTube/Instagram URL> [--script-mode faithful|commentary] [--category <name>]",
        "  npm run start:podcast -- --resume <BN-YYYY-NNN>",
        "  npm run start:podcast -- --validate-only   (config/registry/Class-A checks, no network extraction)",
        "",
        "Publishing is manual. Operators must supply registry entries (config/podcast-sources.json),",
        "voice approval (config voice.approved), templates + rights, and the evidence bound before production use.",
      ].join("\n")
    );
    return args.length === 0 ? 2 : 0;
  }

  if (flag(args, "--validate-only")) {
    const input = argValue(args, "--input");
    const problems: string[] = [];
    let platform: string | null = null;
    if (input) {
      try { platform = validateSourceUrl(input, cfg.input.max_url_length).platform; }
      catch (e) { problems.push(e instanceof Error ? e.message : String(e)); }
    }
    const classA = await assessClassAInventory();
    if (classA.error) problems.push(`Class A Groq endpoint: ${classA.error}`);
    if (!registry.entries.length) problems.push(`source registry has 0 entries (${registryPath}) — live extraction will fail closed as SOURCE_IDENTITY_UNVERIFIED`);
    if (!cfg.voice.approved) problems.push(`voice profile ${cfg.voice.profile_id} not operator-approved (config voice.approved=false) — voice stage will block`);
    if (cfg.evidence.max_false_acceptance_rate === null) problems.push("evidence max_false_acceptance_rate not operator-approved (config evidence.max_false_acceptance_rate=null)");
    console.log(JSON.stringify({
      ok: problems.length === 0,
      platform,
      registryEntries: registry.entries.length,
      registrySha256: registry.sha256,
      registryVersion: registry.version,
      classA,
      voiceApproved: cfg.voice.approved,
      evidenceBound: cfg.evidence.max_false_acceptance_rate,
      problems,
    }, null, 2));
    return problems.length ? 1 : 0;
  }

  const resume = argValue(args, "--resume");
  const input = argValue(args, "--input");
  if (!resume && !input) {
    console.error("error: --input <URL> or --resume <BN-YYYY-NNN> required (see --help)");
    return 2;
  }
  const scriptModeRaw = argValue(args, "--script-mode");
  const scriptMode: ScriptMode | null =
    scriptModeRaw === "faithful" || scriptModeRaw === "commentary" ? scriptModeRaw : scriptModeRaw ? (() => { throw new PodcastError("CONFIG_INVALID", `--script-mode must be faithful|commentary, got ${scriptModeRaw}`); })() : null;

  const result = await runPodcast(input ?? "", {
    categoryOverride: argValue(args, "--category"),
    scriptModeOverride: scriptMode,
    resumeEpisodeId: resume,
    acknowledgeRetained: flag(args, "--acknowledge-retained"),
    log: line => console.log(line),
  });
  console.log(`\nEpisode ${result.episodeId} complete.`);
  console.log(`  MP4: ${result.mp4Path}`);
  console.log(`  render_ready: ${result.renderReady}`);
  console.log(`  publication_cleared: ${result.publicationCleared} (operator rights gates apply — publishing is manual)`);
  console.log(`  Manifest: ${path.join(result.episodeDir, "manifest.json")}`);
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main()
    .then(code => { process.exitCode = code; })
    .catch(e => {
      if (e instanceof PodcastError) {
        console.error(`\n[${e.code}] ${e.message}`);
        if (e.diagnostic) console.error(`  diagnostic: ${e.diagnostic.slice(0, 600)}`);
      } else {
        console.error(`\n[UNEXPECTED] ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
      }
      process.exitCode = 1;
    });
}
