# ZERO & INFINITY Podcast — Specification V2.4.2 Changelog

**Baseline:** V2.4.1 (`SPECIFICATION_V2.4.1.md`, `IMPLEMENTATION_PLAN_V2.4.1.md`,
`CHANGELOG_V2.4.1.md`) — retained unchanged, as are V2.4, V2.3, and the
Phase 0 inspection report.
**This revision:** `SPECIFICATION_V2.4.2.md`, `IMPLEMENTATION_PLAN_V2.4.2.md`
(consistency amendment only; architecture unchanged).
**Status:** Draft for targeted recheck of the amended sections. **Not
frozen, not committed as a freeze.** Freeze (V2.4.2) and Phase 0
authorization remain separate, ungranted decisions.

## Verification note (one finding relocated)

Findings 1–5, 7, and 8 were confirmed exactly as stated in the V2.4.1
texts. Finding 6 (stale `src/podcast/` path) is real but its location
was misattributed: the stale deliverable sits in **Specification §18
Phase 0 deliverables** (`src/podcast/ skeleton`), inherited from the
V2.3 logical structure. Plan §5 already said `src/channels/podcast/`.
V2.4.2 fixes the Specification occurrence and adds an explicit
"must NOT be created" note; the plan's §3 mapping remains authoritative.
No other `src/podcast/` deliverable exists in either document (the one
remaining plan occurrence is the explanatory "building `src/podcast/*.py`
literally would duplicate…" sentence).

## The eight amendments

| # | Finding | Amendment |
|---|---|---|
| 1 | `render_ready` formula omitted §1.4's manifest/package conditions | §12.1 formula gains `manifest_persisted` and `package_complete`; §13.1 defines them as recorded inputs set only after the corresponding durable operations succeed, and gives the non-circular persistence order: validate output → assemble package + persist **core** manifest → set the two flags → derive → persist final manifest revision → verify → SQLite update. A valid MP4 without that sequence is not `render_ready`. Phase 6 task 23 + fixture 23 updated |
| 2 | `cleanup_status` initialised to `failed` before any attempt | Fourth state `pending` added (§9.3 lifecycle `pending → verified \| failed → acknowledged_retained`); §13 record initialises to `"pending"`; unattempted cleanup is never labelled failed, while readiness still fails closed (requires exactly `"verified"`) |
| 3 | Rule 14 didn't encode Requirement B | Rule 14 rewritten: Class S traffic requires **A** (validated, pinned, non-public-rejecting destinations) **and B** (manifest/discovered-URL validation before fetch); neither CONNECT proxy nor `yt-dlp --proxy` alone satisfies the complete rule |
| 4 | "Every outbound connection" scope ambiguous vs. Phase 0 Groq smoke call | **Design decision taken in V2.4.2 (§6.6 scope):** traffic classified by URL/content provenance. **Class S** (source-derived/discovered fetching incl. yt-dlp/helpers): A+B, fail-closed. **Class A** (operator-configured services, e.g. Groq): exact configured origin, startup validation, TLS on, non-public rejected absent an explicit recorded local-endpoint exception; B n/a; not routed through/blocked by the Class S mechanism — this legitimises the Phase 0 smoke call, whose Class A inventory Phase 0 now records. **Class L** local IPC/filesystem. Other channels out of scope (Rule 12); a fetched source-derived URL is Class S regardless of which client fetches it. §2, §3.1, §17.1, Rule 14 aligned |
| 5 | `publication_cleared` wording lumped identity into operator evidence | §12.1/§13.1 now split evidence sources: `source_identity_verified` from the successful §6.5 registry-validation record (machine-verified, set by the identity stage); permission/rights/approval/music conditions from operator evidence only. Clearance still requires all of them |
| 6 | Stale `src/podcast/` skeleton path | Spec §18 Phase 0 deliverables now `src/channels/podcast/` skeleton with "must NOT be created" note for `src/podcast/`; §15 Python tree remains logical-only per the plan mapping |
| 7 | Plan §8 decision references ambiguous (§6.5/§6.10/… mix plan decisions with spec sections) | §8 now labels each: *Implementation Plan §6, decision #5/#10/#13/#11*, with the corresponding Spec section (§6.4/§6.5/§6.6) cited separately for the technical requirement |
| 8 | Plan §1 heading stale ("V2.4 draft") | Heading now "(operator decision, 2026-12-06; V2.4.2 draft)"; header, authorization bullets, decision #1, and §8 all updated to V2.4.2. Both decisions remain unchecked: freeze **not given**, Phase 0 **not authorized** |

## What did not change

Pipeline architecture, platform strategy, nine categories, transcription,
script modes, Chatterbox integration, rendering concept, phase order,
all V2.4/V2.4.1 thresholds and gates other than the wording/formula
completions above. V2.3, V2.4, and V2.4.1 files are untouched.

## Files in this revision

```
docs/podcast/
├── SPECIFICATION_V2.3.md / IMPLEMENTATION_PLAN_V2.3.md   (unchanged)
├── PHASE0_INSPECTION_REPORT.md                           (unchanged)
├── SPECIFICATION_V2.4.md / IMPLEMENTATION_PLAN_V2.4.md / CHANGELOG_V2.4.md     (unchanged)
├── SPECIFICATION_V2.4.1.md / IMPLEMENTATION_PLAN_V2.4.1.md / CHANGELOG_V2.4.1.md (unchanged)
├── SPECIFICATION_V2.4.2.md                               (new — current candidate)
├── IMPLEMENTATION_PLAN_V2.4.2.md                         (new)
└── CHANGELOG_V2.4.2.md                                   (this file)
```

Next: short targeted recheck of the amended sections only. If clean,
the two independent decisions — freeze V2.4.2, authorize Phase 0 only —
are yours. This amendment takes neither.
