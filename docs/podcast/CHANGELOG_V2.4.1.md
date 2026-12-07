# ZERO & INFINITY Podcast — Specification V2.4.1 Changelog

**Baseline:** V2.4 (`SPECIFICATION_V2.4.md`, `IMPLEMENTATION_PLAN_V2.4.md`,
`CHANGELOG_V2.4.md`) — retained unchanged, as are V2.3 and the Phase 0
inspection report.
**This revision:** `SPECIFICATION_V2.4.1.md`, `IMPLEMENTATION_PLAN_V2.4.1.md`
(five targeted corrections + eight refinements; architecture unchanged).
**Status:** Draft for final consistency review. **Not frozen, not
committed as a freeze.** Freeze (V2.4.1) and Phase 0 authorization remain
separate, ungranted decisions. No production code is authorized here.

## Verification of the review findings

Each finding was checked against the V2.4 text before amending:

- **Publishability (§12.1 vs §13): valid P0.** V2.4 §12.1 defined
  `publishable = production_ready AND music_confirmed`, which can be
  true while `source_permission_status`, `publishing_rights_verified`,
  and `publication_approved` are still `unknown`/`false` per §13.
- **Egress mechanism (§6.6): valid P0.** V2.4 called a local proxy "one
  acceptable implementation" without distinguishing destination
  pinning from manifest-content inspection; an HTTPS `CONNECT` tunnel
  is TLS-blind and cannot validate URLs inside encrypted manifests.
- **Instagram identity (§6.5/§6.4): valid P1.** Fail-closed was correct
  but the operational consequence (extraction works, stable account ID
  unavailable, adapter unusable) was not recorded as a viability result.
- **Cleanup (§9.3 vs Phase 6): valid P1.** §9.3 allowed an operator-
  acceptance path to publishability; Phase 6 said cleanup-failed is
  never publishable. Contradiction confirmed in text.
- **Evidence bound (§10.3/Phase 3): valid P1.** "Operator-agreed bound
  (set from the measured baseline)" is circular as an acceptance rule.

All eight refinements were also confirmed absent/undefined in V2.4
(translated-track `language_match` was one vague sentence; continuity
divided by zero runs; chunk dedup said "similarity" with no algorithm;
no SQLite transaction boundaries; lock owner was PID+start *time*, not
process-start identity; `Retry-After` had no cap; provenance lacked
registry/enforcement versions; readiness had no single derivation point).

## The five corrections

| # | Correction | Where |
|---|---|---|
| 1 | `publishable` retired. Two centrally derived states: `render_ready` (production-ready template + voice approved + cleanup verified + output validated) and `publication_cleared` (render_ready + identity verified + source permission verified + publishing rights verified + publication approved + music rights confirmed). A successful render never implies legal clearance. Single `deriveReadiness` implementation; renderer/packaging/CLI must call it, never reimplement. (Migration note: any legacy `publishable` field must equal `publication_cleared`.) | Spec §1.4, §12.1–12.2, §13, new §13.1, §17.8, §21 Rule 15, §23–24; Plan §3–6 |
| 2 | §6.6 split into Requirement A (destination control/pinning — CONNECT proxy can satisfy) and Requirement B (manifest/discovered-URL validation before fetch — CONNECT proxy alone cannot). Phase 1 must demonstrate both separately, document limitations, and pass added tests: IPv6 private/reserved, CONNECT tunnelling, private-address manifest segments, env-var/subprocess proxy bypass, direct helper egress. | Spec §6.6, §18 Phase 1, §19.3, §23; Plan §3, §4 Phase 1, decision 11 |
| 3 | Instagram outcomes classified: (1) extracted + identity verified = only production success; (2) extracted but unverifiable = fail closed, recorded honestly; (3) `INSTA_ACCESS_BLOCKED`. Identity is never weakened (handle/title/pattern-only) to manufacture outcome 1. Recorded as Phase 1 viability result. | Spec §6.4, §18 Phase 1; Plan decision 13 |
| 4 | Cleanup is three-state `cleanup_status: verified \| failed \| acknowledged_retained`. The operator-acceptance exception is removed: acknowledgement permits continued processing and audited retention, but an acknowledged failure remains a failure and satisfies neither `render_ready` nor `publication_cleared` (both require `verified`). Resolves the §9.3/Phase 6 contradiction. V2.4 boolean `cleanup.verified` retired. | Spec §9.2–9.3, §13 record, §14.4, Phase 6; Plan §4 Phase 6 |
| 5 | Evidence acceptance de-circularised: freeze the evaluation set, measure with counts (`N` tested, `n` falsely accepted — bare percentages rejected), **operator approves a maximum false-acceptance rate before production use** (recorded, not derived from baseline, not retrospectively adjusted), preserve set + results. Still described as model-assisted, not proof. Bound itself is an operator decision (#14), deliberately unset in the spec. | Spec §10.3, Phase 3; Plan §4 Phase 3, decisions 4/14 |

## Refinements incorporated

| Refinement | Amendment |
|---|---|
| Translated tracks in `language_match` | §7.4: separately reported `language_match_translated` (internal consistency of the translated text only); never source-language evidence, never used to infer spoken language; record `source_language_match: "not_assessed_translated"`; suitability decided on other metrics + provenance flag |
| Zero runs / invalid VAD | §7.4: zero speech runs → coverage/continuity undefined (never 0/0 as 0 or 1), hard-fail with `speech_runs: 0` recorded; invalid VAD → normalize-or-discard, `vad_invalid` recorded, duration-proxy fallback flagged provisional; invalid VAD can never silently pass on a speech basis |
| Chunk dedup similarity | §8.4: normalized token-multiset F1 + restored-interval proximity (≤1.5 s candidate), starting threshold F1 ≥ 0.80, intermediate-band rule (superset-completion only, else keep both + diagnostic); Phase 2 benchmarks threshold/window and records chosen values — candidates, not frozen constants |
| SQLite transactions | §14.4: (1) allocation transaction (ID+row, commit before mkdir), (2) manifest creation then path/hash update transaction, (3) stage completion = manifest persist, then row update. Manifest is recovery truth; SQLite is derived index repaired from manifest on mismatch |
| Process-start identity | §14.4: lock owner = PID + OS process creation/start time + boot/session ID where available + hostname + `run_id`; alive only on PID **and** start-time match (PID-reuse safe); unknown start identity fails closed |
| `Retry-After` cap | §9.1 + config `retries.max_retry_wait_seconds` (starting default 30 s, confirmed Phase 0): within cap replaces scheduled wait; above cap aborts retries as resumable rate-limit failure — no long sleeps, no hammering; unparseable header ignored |
| Provenance versions | §17.8: source registry schema version + file SHA-256; enforcement mechanism ID + version + limitations ref; dedup algorithm/threshold used; `vad_invalid`/zero-run flags |
| Centralized template/readiness validation | §13.1: one `deriveReadiness` in the manifest/rights layer; renderer, packaging, validator, CLI call it; offline matrix tests incl. the V2.4 contradiction case. Error renamed `TEMPLATE_PLACEHOLDER_NOT_READY` |

## Architectural clarification (§1.4, new)

Three distinct successes, stated once and used consistently thereafter:

1. **Processing success** (technical) — source processed, transcript
   validated, script checked, narration generated.
2. **Rendering success** (`render_ready`, technical) — render validated,
   manifest persisted, package complete, cleanup verified.
3. **Publication clearance** (`publication_cleared`, operator) — rights
   and approval gates in §13.1, all operator-evidenced.

Logs, metadata, and operator messaging must not conflate them.

## Files in this revision

```
docs/podcast/
├── SPECIFICATION_V2.3.md            (unchanged historical baseline)
├── IMPLEMENTATION_PLAN_V2.3.md      (unchanged)
├── PHASE0_INSPECTION_REPORT.md      (unchanged)
├── SPECIFICATION_V2.4.md            (unchanged previous candidate)
├── IMPLEMENTATION_PLAN_V2.4.md      (unchanged)
├── CHANGELOG_V2.4.md                (unchanged)
├── SPECIFICATION_V2.4.1.md          (new — current candidate)
├── IMPLEMENTATION_PLAN_V2.4.1.md    (new)
└── CHANGELOG_V2.4.1.md              (this file)
```

## Still provisional / pending

- Egress mechanism choice and its A+B proof (Phase 1); Instagram
  viability outcome (Phase 1, measured — not assumed either way).
- Caption/Hinglish thresholds, chunk dedup threshold/window (benchmarks,
  Phases 1–2); `max_retry_wait_seconds` default (Phase 0 config).
- Operator-approved maximum false-acceptance rate (Phase 3 decision,
  recorded before production use; no number invented here).
- Registry entries, test URLs, narrator reference, template sets,
  `yt-dlp` pinning — as before.

Next: one final consistency review across the V2.4.1 set. Only after
that are the two independent decisions (freeze V2.4.1; authorize Phase 0
only) yours to make. This amendment authorizes neither.
