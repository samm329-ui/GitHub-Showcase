# Contributing

Thanks for taking an interest in GitHub Showcase Generator. This repository is
a local, zero-cost video pipeline, and contributions are welcome as long as
they keep that property intact.

## Ground rules

- **No secrets in git.** API keys belong in an uncommitted `.env` (see
  [`.env.example`](.env.example)); shell exports win over the file. Never commit
  `.env`, tokens, `visual-overrides.json`, `models/`, `samples/` or generated
  videos in `output/`.
- **No new paid requirements.** A free Groq key is the only external account
  the project needs. Changes that require n8n, Playwright, a local LLM or a
  subscription need a strong justification and a maintainer discussion first.
- **Fail loudly.** Discovery, verification and gates deliberately error rather
  than silently inventing facts or bypassing approvals. Keep that behaviour.
- **Presentation changes are separate.** README/metadata polish should not
  quietly alter pipeline behaviour, and behaviour changes should not be buried
  in doc edits.

## Setup

Requires Node.js 22.5+ (for built-in `node:sqlite`), Python 3.9+, Chrome /
Chromium / Edge, and FFmpeg + ffprobe on `PATH`.

```bash
# One-click installers also exist in install/ for Windows, Linux and macOS
npm install
python -m venv .venv
.venv/bin/pip install -r requirements.txt   # Windows: .venv\Scripts\pip install ...
npm run check
npm test
```

The Python installer prefetches the Chatterbox-Turbo 350M checkpoint into the
Hugging Face cache once. If you already have it, set `SKIP_MODELS=1`; pin a local
snapshot with `CHATTERBOX_MODEL_DIR`. See [install/README.md](install/README.md) for troubleshooting
and [docs/configuration.md](docs/configuration.md) for every environment
variable.

## Before you open a pull request

```bash
npm run check        # TypeScript: src + tests + tools
npm test             # node:test suite
npm run preview      # single-frame preview with the fixture repository
```

If your change affects narration, voice or rendering, also do a short real run
against a throwaway repository and attach the relevant `temp/<run>/qa.json` or
screenshots. Never publish a generated video that uses
`LONGFORM_ALLOW_UNVERIFIED_ASSETS=1`.

## Where to make changes

| Goal | Starting point |
| --- | --- |
| Discovery scoring / no-repeat rules | `src/`, `docs/configuration.md` |
| Narration writer or quality gates | `src/config.ts`, `src/narration-ir.ts` |
| Voice, speed, TTS text | `src/voice.ts`, `src/tts-text.ts`, `tools/python/` |
| Captions / scroll / mascot / callouts | `src/config.ts`, `src/callout-overlay.ts`, `src/impact-accents.ts`, `tools/preview/` |
| Lazy News evidence and gates | `src/channels/news/`, `docs/lazy-news.md` |
| Octavia long-form | `src/longform/`, `docs/longform/` |
| Docs and site presentation | `README.md`, `docs/`, `.github/` |

## Workflow

1. Fork and create a topic branch from `main`, e.g. `fix/caption-wrap` or
   `docs/reader-onboarding`.
2. Keep commits focused. Use the existing convention: `feat:`, `fix:`, `docs:`,
   `test:`, `refactor:`, `chore:`.
3. Fill in the [pull request template](.github/PULL_REQUEST_TEMPLATE.md) and
   link the issue you are closing.
4. Be responsive to review. Changes to gates, discovery fairness and licensing
   get extra scrutiny by design.

## Reporting bugs and ideas

Use the [bug report](.github/ISSUE_TEMPLATE/bug_report.yml) or
[feature request](.github/ISSUE_TEMPLATE/feature_request.yml) template. Include
the exact command, channel, OS and versions. For vulnerabilities, follow
[SECURITY.md](SECURITY.md) instead of opening a public issue.

## Code of conduct

Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Licence

By contributing you agree that your contribution is licensed under the
project's [MIT licence](LICENSE).
