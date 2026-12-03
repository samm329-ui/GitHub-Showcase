# Configuration reference

All pipeline behaviour is driven by environment variables (there is no second
config file for behaviour) plus one optional presentation file:

| File | Written by | Read at | Purpose |
| --- | --- | --- | --- |
| `.env` | you (gitignored) | entry points & `run.bat` | API tokens and overrides |
| `visual-overrides.json` | the live preview (gitignored, atomic write) | pipeline startup | Presentation tuning (mascot, card, caption, callout, impact) |

`run.bat` and the pipeline entry points load `.env` automatically; a
shell-exported value always wins over the file.

**Precedence for visual values:** environment variable → `visual-overrides.json` → committed default.
Delete `visual-overrides.json` to return to the committed composition. The
file stores the complete composition the preview authored; it is loaded once
at startup, invalid files are ignored with a warning, and the card is always
re-centred on the stage from the stored width/height.

## GitHub Showcase channel & shared engine

**Priority discovery.** Repositories in the spaces the audience rewards are
selected more often, in three tiers (single best match per repo, added to the
score, capped at +12; hard gates never move):

| Tier | Categories | Bonus |
| --- | --- | --- |
| S — proven winners | `ai-agents` (agentic automation, MCP), `ai` (RAG, LLM, transformers, MLOps) | +12 |
| A — mainstream blow-ups | `finance`, `cybersecurity` (defensive/ethical hacking), `life-tools` (self-hosted, privacy, habits), `media-studio` (audio/video editing, podcasts), `graphics-3d` (3D modeling, Blender, CAD), `scrapers` (scraping, extraction, visualizers) | +10 |
| B — useful, not audience-moving | `innovation`, `dev-tools` | +6 |

A match also lowers the eligibility floor from 65 to `SHOWCASE_PRIORITY_MIN_SCORE`
(55 by default), and a repository matching none of the S/A/B zones cannot win a
`mainstream` sweep at all. `mainstream` is the default discovery mode (override
with `SHOWCASE_DISCOVER_MODE`); it sweeps one `topic:` query per S/A zone ranked
by stars, e.g. `npm run start -- --discover` or `--mode mainstream`.
Matched categories are recorded on every run (`selection.priorityCategories` in
the dataset) so tiers can be re-weighted from real view counts.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SHOWCASE_TARGET_SECONDS` | 35 | Target narration length (`--length` wins when set) |
| `SHOWCASE_FPS` | 30 | Output frame rate |
| `SHOWCASE_TEMP_DIR` | `temp/` | Working directory for run artifacts |
| `SHOWCASE_OUTPUT_DIR` | `output/` | Final MP4 directory |
| SHOWCASE_DB | db/showcase-history.db | SQLite history database (GitHub channel) |
| NEWS_DB | db/news-history.db | SQLite history database (Lazy News channel) |
| SHOWCASE_DB_DIR | db/ | Directory holding both channel databases |
| `SHOWCASE_MIN_SCORE` | 65 | Eligibility threshold for discovery |
| `SHOWCASE_PRIORITY_MIN_SCORE` | 55 | Eligibility threshold when the repository matches a priority category (see below) |
| `SHOWCASE_DISCOVER_MODE` | `mainstream` | Discovery mode when `--mode` is not passed (`mainstream` / `practical` / `popular` / `underdog` / `emerging` / `topic`). A non-priority repository cannot win a `mainstream` sweep |
| `GROQ_API_KEY` | (none) | **Required** (default writer) Groq API key from console.groq.com |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Groq chat model (free tier: try `openai/gpt-oss-20b` if you hit 429s) |
| `GROQ_BASE_URL` | `https://api.groq.com/openai/v1` | Groq API base URL |
| `GROQ_TIMEOUT_MS` | 60000 | Per-request timeout |
| `GROQ_MAX_RETRIES` | 3 | Retries after the initial attempt (429/backoff honoured) |
| `GROQ_MAX_TOKENS` | 3000 | Completion token cap (reasoning + script; the script itself is ~1k) |
| `GROQ_REASONING_EFFORT` | `low` (gpt-oss only) | `medium`/`high`/`off` — `off` removes the field entirely |
| `GROQ_MAX_INPUT_CHARS` | 4500 | README is trimmed to this before the prompt |
| `GROQ_MAX_PROMPT_FACTS` | 30 | Fact-ledger payload cap (highest-confidence first) |
| `SHOWCASE_SCRIPTER` | `llm` | `llm` = Groq writer; `rule` = legacy offline composer |
| `SHOWCASE_SCRIPTABILITY_GATE` | `0` | `1` restores the old hard scriptability skip |
| `CHATTERBOX_VOICE` | `assets/github/voice/mascot-reference.wav` | Reference WAV for the narrator voice (auditioned mascot voice); `"builtin"` uses the checkpoint voice |
| `CHATTERBOX_REFERENCE` | (none) | Optional >5s WAV carrying the exact emotion/timbre to clone; takes precedence over `CHATTERBOX_VOICE` |
| `CHATTERBOX_MODEL_DIR` | (none) | Local snapshot dir of `ResembleAI/chatterbox-turbo`; empty uses the HF cache/download |
| `CHATTERBOX_DEVICE` | `auto` | `auto` (CUDA → MPS → CPU), `cuda`, `cpu` or `mps`. The Windows installer adds the CUDA PyTorch build automatically when an NVIDIA GPU is present; on a small card the transformer runs on the GPU and the vocoder on the CPU |
| `CHATTERBOX_TEMPERATURE` | `0.8` | Sampling temperature |
| `CHATTERBOX_TOP_P` | `0.95` | Nucleus sampling |
| `CHATTERBOX_REPETITION_PENALTY` | `1.2` | Repetition penalty |
| `CHATTERBOX_SEED` | `0` | Fixed seed for reproducible narration |
| `CHATTERBOX_SPEED` | `1.0` | Kept for metadata compatibility; Chatterbox-Turbo has no speed control and ignores it |
| `CHATTERBOX_LANG` | `en-us` | Kept for compatibility; Turbo is English-only |
| `KOKORO_VOICE` / `KOKORO_SPEED` / `KOKORO_LANG` | (none) | Legacy fallbacks for the variables above |
| `SHOWCASE_MASCOT_WIDTH_RATIO` | `0.6306` | Presenter width as a fraction of the 1080 px canvas (681 px) |
| `SHOWCASE_MASCOT_OFFSET_X` | `-60` | Presenter `right` CSS offset (negative extends past the canvas edge) |
| `SHOWCASE_MASCOT_OFFSET_Y` | `462` | Presenter `bottom` offset; part of the Instagram-safe mascot/bubble/caption group (bottom-safe) |
| `SHOWCASE_CAPTION_TOP_PX` | `1388` | Caption panel `top`; same Instagram-safe group as the mascot/bubble |
| `GITHUB_TOKEN` | (none) | Raises the GitHub API rate limit |
| `CHROME_DEBUG_URL` | `http://127.0.0.1:9222` | Chrome DevTools endpoint |
| `SHOWCASE_CAPTURE_COLOR_SCHEME` | `dark` | Theme of the captured repository page (`dark`/`light`/`auto`). GitHub renders from the OS color-scheme, so without the pin captures were light on light-mode Linux — which does not sit on the white stage; always dark by default |
| `SHOWCASE_CHARACTER_PNG` | `assets/github/presenter/character.png` | Primary transparent presenter; `none` disables the layer |
| `SHOWCASE_CHARACTER_POINT_PNG` | `assets/github/presenter/character.png` | Optional pointing pose; falls back to the primary cut-out |
| `SHOWCASE_CHARACTER_CLOSE_PNG` | `assets/github/presenter/character-close.png` | Optional medium CTA pose |
| `SHOWCASE_CALLOUT_PNG` | `assets/github/callout/callout-bubble.png` | Speech bubble shell; transparent background with separate copy |
| `SHOWCASE_SFX_MASCOT` | `1` | `0` disables the mascot slide-in entrance sound effect |
| `SHOWCASE_SFX_CALLOUT` | `1` | `0` disables the callout bubble pop sound effect |

The product rule is a hard maximum of 58 seconds.

## Lazy News channel

`NEWS_*` variables are documented with the channel itself, in
[`lazy-news.md`](lazy-news.md) (gates cannot be bypassed by any variable).
`.env.example` shows the common ones inline.
