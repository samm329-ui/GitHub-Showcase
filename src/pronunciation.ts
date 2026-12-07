/**
 * Pronunciation dictionary.
 *
 * Display text keeps the correct spelling ("Next.js", "npx", "CLI"). Spoken
 * text uses a form a TTS model can actually pronounce. The mapping is
 * explicit and whole-token: a blind global substitution would corrupt
 * unrelated words.
 *
 * Casing is never a reason for a mispronunciation: "CLI", "cli" and "Cli"
 * all become "C L I". Lowercase acronyms are the worst case for TTS —
 * it reads "cli" as "KLI" and "llm" as "LM". Entries are case-insensitive
 * by default. `matchMode: "exact"` is reserved for tokens that are also
 * ordinary English words (e.g. "rag", "go", "rest") and must only be
 * rewritten when the author actually wrote the acronym.
 *
 * An acronym with a doubled letter ("LLM", "CSS") is spelled with letter
 * *names* ("el el em", "see ess ess") rather than spaced capitals. The
 * voice merges two identical spaced letters into one sound — "L L M" is
 * heard as "LMS" — while repeated letter-name words are pronounced in full
 * (and the duplicate-word pass in tts-text.ts exempts letter names so
 * they are never collapsed). Distinct-letter acronyms keep spaced
 * capitals, which the voice reads reliably. HTTP/HTTPS also keep spaced
 * capitals ("H T T P"): the letter name "aitch" is misread by the voice
 * (heard as "eich"), and an audition confirmed the spaced form reads
 * cleanly.
 *
 * Anything acronym-shaped that still is not in the dictionary (a new
 * product name like "SGLang", "GPT") is spelled generically by
 * `toSpoken` — see `spellGenericAcronym` — so an unknown name degrades
 * to clear letters instead of a slurred pseudo-word.
 */

export type PronunciationEntry = {
  display: string;
  spoken: string;
  matchMode: "exact" | "case-insensitive";
};

const EXACT: PronunciationEntry[] = [
  { display: "Next.js", spoken: "Next dot J S", matchMode: "case-insensitive" },
  { display: "Nuxt.js", spoken: "Nuxt dot J S", matchMode: "case-insensitive" },
  { display: "Vue.js", spoken: "Vue dot J S", matchMode: "case-insensitive" },
  { display: "Node.js", spoken: "Node dot J S", matchMode: "case-insensitive" },
  { display: "Deno.js", spoken: "Deno dot J S", matchMode: "case-insensitive" },
  { display: "Three.js", spoken: "Three dot J S", matchMode: "case-insensitive" },
  { display: "Docker", spoken: "Docker", matchMode: "exact" },
  { display: "Postgres", spoken: "Postgres", matchMode: "exact" },
  { display: "SQLite", spoken: "S Q Lite", matchMode: "case-insensitive" },
  { display: "SQL", spoken: "S Q L", matchMode: "case-insensitive" },
  { display: "HTTP", spoken: "H T T P", matchMode: "case-insensitive" },
  { display: "JSON", spoken: "jay son", matchMode: "case-insensitive" },
  { display: "YAML", spoken: "yam el", matchMode: "case-insensitive" },
  { display: "TOML", spoken: "tomol", matchMode: "case-insensitive" },
  { display: "BIOS", spoken: "bios", matchMode: "case-insensitive" },
  { display: "NAS", spoken: "nahs", matchMode: "case-insensitive" },
  { display: "SAN", spoken: "san", matchMode: "case-insensitive" },
  { display: "CLI", spoken: "C L I", matchMode: "case-insensitive" },
  { display: "GPU", spoken: "G P U", matchMode: "case-insensitive" },
  { display: "RAM", spoken: "ram", matchMode: "case-insensitive" },
  { display: "VRAM", spoken: "vee ram", matchMode: "case-insensitive" },
  { display: "DRAM", spoken: "dee ram", matchMode: "case-insensitive" },
  { display: "SRAM", spoken: "ess ram", matchMode: "case-insensitive" },
  { display: "CUDA", spoken: "cuda", matchMode: "case-insensitive" },
  { display: "NASA", spoken: "nasa", matchMode: "case-insensitive" },
  { display: "CPU", spoken: "C P U", matchMode: "case-insensitive" },
  { display: "API", spoken: "A P I", matchMode: "case-insensitive" },
  { display: "AI", spoken: "A I", matchMode: "exact" },
  { display: "ML", spoken: "M L", matchMode: "case-insensitive" },
  { display: "NLP", spoken: "N L P", matchMode: "case-insensitive" },
  { display: "IoT", spoken: "I O T", matchMode: "case-insensitive" },
  { display: "CDN", spoken: "C D N", matchMode: "case-insensitive" },
  { display: "DNS", spoken: "D N S", matchMode: "case-insensitive" },
  { display: "VPN", spoken: "V P N", matchMode: "case-insensitive" },
  { display: "TCP", spoken: "T C P", matchMode: "case-insensitive" },
  { display: "GPT", spoken: "G P T", matchMode: "case-insensitive" },
  { display: "SGLang", spoken: "S G L ang", matchMode: "case-insensitive" },
  { display: "OpenAI", spoken: "Open A I", matchMode: "case-insensitive" },
  { display: "ChatGPT", spoken: "Chat G P T", matchMode: "case-insensitive" },
  { display: "uv", spoken: "U V", matchMode: "case-insensitive" },
  { display: "SDK", spoken: "S D K", matchMode: "case-insensitive" },
  { display: "TUI", spoken: "T U I", matchMode: "case-insensitive" },
  { display: "SSR", spoken: "ess ess ar", matchMode: "case-insensitive" },
  { display: "TLS", spoken: "T L S", matchMode: "case-insensitive" },
  { display: "SSH", spoken: "ess ess aitch", matchMode: "case-insensitive" },
  { display: "UI", spoken: "U I", matchMode: "case-insensitive" },
  { display: "URL", spoken: "U R L", matchMode: "case-insensitive" },
  { display: "CPU-only", spoken: "CPU only", matchMode: "case-insensitive" },
  { display: "MIT license", spoken: "M I T license", matchMode: "case-insensitive" },
  { display: "Apache 2.0", spoken: "Apache two point zero", matchMode: "exact" },
  { display: "GPL", spoken: "G P L", matchMode: "case-insensitive" },
  { display: "AGPL", spoken: "A G P L", matchMode: "case-insensitive" },
  { display: "MPL 2.0", spoken: "M P L two point zero", matchMode: "case-insensitive" },
  { display: "Rust", spoken: "Rust", matchMode: "exact" },
  { display: "Go", spoken: "Go", matchMode: "exact" },
  { display: "LangChain", spoken: "Lang Chain", matchMode: "exact" },
  { display: "PyTorch", spoken: "Pytorch", matchMode: "exact" },
  { display: "ffmpeg", spoken: "eff eff em pee ee gee", matchMode: "case-insensitive" },
  { display: "npx", spoken: "n p x", matchMode: "case-insensitive" },
  { display: "npm", spoken: "n p m", matchMode: "case-insensitive" },
  { display: "pnpm", spoken: "p n p m", matchMode: "case-insensitive" },
  { display: "pip", spoken: "pip", matchMode: "case-insensitive" },
  { display: "JSONL", spoken: "jay son el", matchMode: "case-insensitive" },
  { display: "GitHub Actions", spoken: "GitHub Actions", matchMode: "exact" },
  { display: "macOS", spoken: "Mac O S", matchMode: "exact" },
  { display: "Linux", spoken: "Linux", matchMode: "exact" },
  { display: "Windows", spoken: "Windows", matchMode: "exact" },
  { display: "PostgreSQL", spoken: "Postgres S Q L", matchMode: "exact" },
  { display: "FFI", spoken: "eff eff eye", matchMode: "case-insensitive" },
  { display: "PEP 8", spoken: "P E P eight", matchMode: "exact" },
  { display: "GitHub", spoken: "Git Hub", matchMode: "exact" },
  { display: "HTML", spoken: "H T M L", matchMode: "case-insensitive" },
  { display: "CSS", spoken: "see ess ess", matchMode: "case-insensitive" },
  { display: "HTTPS", spoken: "H T T P S", matchMode: "case-insensitive" },
  { display: "JS", spoken: "J S", matchMode: "case-insensitive" },
  { display: "TS", spoken: "T S", matchMode: "case-insensitive" },
  { display: "CI", spoken: "C I", matchMode: "case-insensitive" },
  { display: "CD", spoken: "C D", matchMode: "case-insensitive" },
  { display: "OS", spoken: "O S", matchMode: "case-insensitive" },
  { display: "iOS", spoken: "eye O S", matchMode: "exact" },
  { display: "IP", spoken: "I P", matchMode: "case-insensitive" },
  { display: "LLM", spoken: "el el em", matchMode: "case-insensitive" },
  { display: "LLMs", spoken: "el el ems", matchMode: "case-insensitive" },
  { display: "vLLM", spoken: "vee el el em", matchMode: "case-insensitive" },
  { display: "MCP", spoken: "M C P", matchMode: "case-insensitive" },
  { display: "RAG", spoken: "R A G", matchMode: "exact" },
  { display: "RSSHub", spoken: "R S S Hub", matchMode: "case-insensitive" },
  { display: "RSS", spoken: "R S S", matchMode: "case-insensitive" },
  { display: "REST", spoken: "rest", matchMode: "exact" },
  { display: "gRPC", spoken: "G R P C", matchMode: "case-insensitive" },
  { display: "WASM", spoken: "wasum", matchMode: "case-insensitive" },
  { display: "OAuth", spoken: "O Auth", matchMode: "exact" },
  { display: "JWT", spoken: "J W T", matchMode: "case-insensitive" },
  { display: "ORM", spoken: "O R M", matchMode: "case-insensitive" },
  { display: "TTS", spoken: "tee tee ess", matchMode: "case-insensitive" },
  { display: "PDF", spoken: "P D F", matchMode: "case-insensitive" },
  { display: "CSV", spoken: "C S V", matchMode: "case-insensitive" },
  { display: "XML", spoken: "X M L", matchMode: "case-insensitive" },
  { display: "UUID", spoken: "you you eye dee", matchMode: "case-insensitive" },
  { display: "VLM", spoken: "V L M", matchMode: "case-insensitive" },
  { display: "DAW", spoken: "daw", matchMode: "case-insensitive" },
  { display: "CTF", spoken: "C T F", matchMode: "case-insensitive" },
  { display: "OSINT", spoken: "O S I N T", matchMode: "case-insensitive" },
  { display: "MIDI", spoken: "mid ee", matchMode: "case-insensitive" },
  { display: "VST3", spoken: "V S T three", matchMode: "case-insensitive" },
  { display: "VST", spoken: "V S T", matchMode: "case-insensitive" },
  { display: "ASIO", spoken: "ah see oh", matchMode: "case-insensitive" },
  { display: "STL", spoken: "S T L", matchMode: "case-insensitive" },
  { display: "CAD", spoken: "C A D", matchMode: "exact" },
  { display: "GUI", spoken: "G U I", matchMode: "case-insensitive" },
  { display: "C++", spoken: "cee plus plus", matchMode: "case-insensitive" },
  { display: "C#", spoken: "cee sharp", matchMode: "case-insensitive" },
  { display: "F#", spoken: "eff sharp", matchMode: "case-insensitive" },
  { display: "README", spoken: "read me", matchMode: "case-insensitive" },
  { display: "EMFILE", spoken: "em file", matchMode: "case-insensitive" },
  { display: "bunx", spoken: "bun X", matchMode: "case-insensitive" },
];

/** Longest-first so `Node.js` wins over a hypothetical `js` entry. */
const SORTED = [...EXACT].sort((a, b) => b.display.length - a.display.length);

const ESCAPE = /[.*+?^${}()|[\]\\]/g;

/** A spoken form made only of separated capital letters, e.g. "L L M". */
const LETTER_SPELLING = /^(?:[A-Z] )*[A-Z]$/;

/**
 * All-letters display forms keyed by their lowercase spelling. Narration
 * sometimes arrives already spaced out ("L L M", "A I") — from an earlier
 * pass or an author who ignored the prompt — and the whole-token entries
 * below cannot see the compact acronym inside it. Collapsing a spaced run
 * back to its compact form first lets the same entry rewrite it, so a
 * doubled letter is letter-named however the text arrived.
 */
const COMPACT_FORMS = new Map(
  EXACT.filter(entry => /^[A-Za-z]+$/.test(entry.display)).map(entry => [
    entry.display.toLowerCase(),
    entry.display,
  ])
);
const SPACED_RUN = /\b(?:[A-Za-z] ){1,9}[A-Za-z]\b/g;

const LETTER_NAMES: Record<string, string> = {
  A: "ay", B: "bee", C: "cee", D: "dee", E: "ee", F: "eff", G: "gee",
  H: "aitch", I: "eye", J: "jay", K: "kay", L: "el", M: "em", N: "en",
  O: "oh", P: "pee", Q: "cue", R: "ar", S: "ess", T: "tee", U: "you",
  V: "vee", W: "double-u", X: "ex", Y: "why", Z: "zee",
};

/**
 * Spell an uppercase acronym the way it is actually pronounced: spaced
 * capitals when every letter is distinct ("G P T"), repeated letter
 * names when a letter repeats ("BFF" → "bee eff eff") — the spaced-
 * capital form ("F F") is what the voice merges into one sound.
 */
export function spellGenericAcronym(upper: string): string {
  const letters = upper.toUpperCase().split("");
  const hasRepeat = letters.some((ch, i) => ch === letters[i - 1]);
  if (!hasRepeat) return letters.join(" ");
  return letters.map(ch => LETTER_NAMES[ch] ?? ch).join(" ");
}

/** All-caps tokens the dictionary did not claim, e.g. "GPT", "NASA". */
const GENERIC_CAPS = /(?<![\w.])[A-Z]{2,10}\b/g;
/** Acronym prefix + lowercase tail, e.g. "SGLang", "ABTest". */
const GENERIC_PREFIX = /(?<![\w.])([A-Z]{3,})([a-z]{2,})\b/g;

/**
 * Rewrite text for speech without touching the on-screen spelling.
 * Replacement is whole-token so `Go` inside `Google` is never rewritten.
 * Casing is ignored for acronym entries, and a plural acronym ("llms")
 * keeps its "s" as a separate spoken letter ("L L M s").
 */
export function toSpoken(text: string): string {
  let spoken = text.replace(SPACED_RUN, run => {
    const compact = run.replace(/ /g, "");
    const hit = COMPACT_FORMS.get(compact.toLowerCase());
    if (hit) return hit;
    if (compact.length > 2 && /s$/i.test(compact)) {
      const base = COMPACT_FORMS.get(compact.slice(0, -1).toLowerCase());
      if (base) return `${base}s`;
    }
    return run;
  });
  for (const entry of SORTED) {
    const core = entry.display.replace(ESCAPE, "\\$&");
    const pluralize = LETTER_SPELLING.test(entry.spoken);
    const source = `(?<![\\w])${core}${pluralize ? "(s)?" : ""}(?![\\w])`;
    const pattern = new RegExp(source, entry.matchMode === "exact" ? "g" : "gi");
    spoken = spoken.replace(pattern, (...args: unknown[]) => {
      const suffix = pluralize ? args[1] : undefined;
      return `${entry.spoken}${typeof suffix === "string" ? " s" : ""}`;
    });
  }
  // Generic fallback for acronym-shaped tokens no entry claimed (new
  // product names): spell them so the voice reads letters, not a slur.
  // Runs after the dictionary, whose spaced/letter-name output contains
  // no 2+-letter uppercase runs for these patterns to re-match.
  spoken = spoken.replace(GENERIC_CAPS, token => spellGenericAcronym(token));
  spoken = spoken.replace(
    GENERIC_PREFIX,
    (_m, prefix: string, tail: string) => `${spellGenericAcronym(prefix)} ${tail}`
  );
  return spoken;
}

/** Exposed so tests can assert the dictionary has no duplicate keys. */
export function pronunciationEntries(): readonly PronunciationEntry[] {
  return EXACT;
}
