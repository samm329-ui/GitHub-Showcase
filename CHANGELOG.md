# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](https://semver.org/). Exact commit dates and the full
history are in `git log`.

## [Unreleased]

### Added

- Repository presentation layer: hero, status badges, highlights, contents and
  channel overview in `README.md`.
- Community files: issue forms, pull request template, contributing guide, code
  of conduct, security policy and this changelog.
- `.github/TOPICS.md` with the recommended GitHub topics and a one-command
  `gh repo edit` snippet for discoverability.

## [1.1.0]

### Added

- Strict no-repeat discovery: every previously attempted repository is excluded
  by both name and GitHub node ID, and archived scripts in `dataset/github/`
  participate in the identity lookup, so renames cannot slip through.
- `--force` is now required to deliberately regenerate a repository that has
  already been attempted, and is gated to `--repo` use.
- Demo-expansion retry, prompt refinements and question-mark cleanup for the
  Groq narration writer.
- Third production mode, **Octavia** long-form 16:9 episodes, with deterministic
  five-repository selection, checkpointed recovery and a hybrid renderer.

### Changed

- Discovery rejects repositories by node ID as well as by full name.
- History and dataset lookups share one archived-identity path.

### Fixed

- Script-quality issues around demo expansion and trailing punctuation.
- Selection edge cases where a renamed repository could be chosen again.

### Tests

- Coverage for renamed-repository rejection, archived identity lookup, strict
  history exclusion and the new prompt/punctuation rules.

## Licence

Released under the [MIT licence](LICENSE).
