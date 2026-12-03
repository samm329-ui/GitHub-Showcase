# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.1.x | ✅ |
| < 1.1 | ❌ |

## Reporting a vulnerability

Please **do not** open a public issue for a security problem.

1. Use GitHub's private vulnerability report: **Security → Report a
   vulnerability** on this repository, if enabled for your account.
2. If that is unavailable, open a minimal issue that says only "please contact
   the maintainer about a security issue" and wait for a private channel to be
   arranged. Do not include exploit details in the public issue.

Include the affected version, the component (installer, discovery, news gates,
renderer, preview server, local tooling), and a minimal reproduction if you can
share one safely.

**Never send API keys, GitHub tokens, `.env` contents, or confidential research
material in a report.**

## Project-specific security notes

- **Chrome remote debugging ports are local-only.** The GitHub channel uses
  port `9222`; Lazy News uses `9223` for evidence and `9224` for rendering.
  Never bind these to `0.0.0.0` or expose them to the public internet — CDP is
  effectively remote code execution. The run scripts start a temporary profile
  for this reason.
- **Secrets stay local.** `.env` and `.env.local` are gitignored. Shell-exported
  values always win over the file. If you accidentally commit a key, rotate it
  immediately at [GitHub](https://github.com/settings/tokens) or
  [Groq](https://console.groq.com/keys) — deleting the commit is not enough.
- **Preview writes one local file.** The live visual tuner writes only
  `visual-overrides.json`, which is gitignored. Treat a shared override file as
  untrusted input.
- **Untrusted repository content is rendered.** Discovery can point the engine
  at arbitrary public repositories and their README content. Review generated
  claims before publishing; do not run the pipeline against repositories you do
  not trust.
- **News sources are policy-bound.** The Lazy News channel never bypasses
  paywalls, 403s or CAPTCHAs, and only uses facts from permitted primary
  records. Do not add sources that require evasion.
- **Human gates are not optional.** Gate A, Gate B and Gate C in the news
  channel cannot be disabled by an environment variable. Reports suggesting a
  bypass will be declined.

## What is in scope

- Secret exposure or credential handling
- Local server / CDP exposure
- Injection through repository README or news evidence into narration or render
- Supply-chain issues in installers or dependencies
- Bypasses of the approval gates or source-permission policy

## What is out of scope

- Non-deterministic Groq output and heuristic discovery ranking (documented
  limitations, not vulnerabilities)
- Behaviour of third-party services (GitHub, Groq, Chatterbox model hosting (Hugging Face))
- Reports that require exposing a debugging port to the internet to reproduce
