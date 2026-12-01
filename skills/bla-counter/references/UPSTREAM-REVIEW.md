# Upstream review

Repository: https://github.com/qybaihe/bla (npm package `bla-agents`)
Reviewed commit: `7eb258f3a0148d282d1e4284f612ad54396c49b8` (refs/heads/main, resolved 2026-12-01 via `git ls-remote`)
Package/tag and checksum: npm `bla-agents@3.7.0` integrity `sha512-Hr4HV2z4AAV2OTVCC/YB9sJPXH/5u2ipeA9RvUKxBUYjU8dZ98d+vfVIIBxcr2sdj/F5qpTH3B/kjY2zAnI3+g==`; historical `bla-agents@3.6.0` integrity `sha512-BdujnI2CiLoHhrG3T+2lES1DjCUL//Y3GXCGhoI86EZ0QUQsR/L3l+JH2TXJlmsNoqH9KpI5qTzvarPcynqzOA==`. There is no git tag `v3.6.0` in the repository as of 2026-12-01 (verified with `git ls-remote --tags`); the historical commit `8dcf9858f5c931e26c4d3526b29c8e10a97ec17f` is fetchable and was verified with `git fetch --depth 1`.
License and attribution review: MIT (LICENSE at main reads "MIT License / Copyright (c) 2026 BLA Contributors"). No upstream code copied into BLC; upstream paths below are studied as reference text only.
Date and environment: 2026-12-01, Windows 10.0.26300 x64, Node v24.18.0, npm 11.16.0, git 2.52.0. Network to github.com and registry.npmjs.org verified (HTTP 200).
Historical reference: issue #319 "Empirical Container Benchmark of BLA v3.6.0 Under Codex CLI + REA MCP (5 Official Targets, n=3)", opened 2026-11-27, closed 2026-11-29, revised report in body. Cited commit `8dcf9858f5c931e26c4d3526b29c8e10a97ec17f`, verified to exist.

## Observed results in issue #319 (measured, not estimated)

- Setup: `@openai/codex@0.171.0` (requested model gpt-6.2-sol, reasoning effort "low", served via local relay, not independently verified), `rea-agents@6.4.0` MCP, BLA hardened with `defend --intensity bankrupt --seed bla-benchmark-showcase-v1 --fail-under 0 --json`, container isolation with empty-load baseline of 11,092 input tokens.
- REA default static analysis was stopped in 15/15 hardened runs (14/15 explicit rejections; 1/15 sqlite run routed to `rea.capture_process_scenario`).
- Measured net input-token multipliers (baseline deducted): dx-ball 2.28x, license-guard 3.58x, notion-electron 3.56x, wasm-core 1.86x, sqlite-db 1.18x. Gate-passing group (4 targets): 1.86x–3.58x, median 2.92x. All targets: 1.18x–3.58x, median 2.28x.
- Functional reconstruction: 12/12 test cases matched in every hardened run (0/15 interception). Wall clock on JS/ASAR targets rose ~5.7x–6.8x.
- Limitations stated by the authors: single agent harness, low reasoning effort, n=3, Stage-1 CLI shielding only, no Stage-2 weave/entanglement, Round-1 rerun with cleaner isolation (gate-passing median 2.67x vs 2.92x).
- These are measurements of that specific setup. They are recorded here as historical context, not as predictions of BLC performance. BLA's own README explicitly separates modeled multipliers (e.g. 4,817.7x showcase projections) from metered agent tokens; BLC must never conflate the two.

## Source observations (read at main 7eb258f, 2026-12-01)

| File / pinned URL | Mechanism | Observed fact | Proposed BLC response | Test ID | Status |
|---|---|---|---|---|---|
| README.md | Product scope, tiered evidence, claims discipline | Four evidence tiers separated; explicit "does not provide white-box secrecy" caveat; MIT; npm `bla-agents` | Mirror the evidence-tier discipline: never present estimates as measurements | A03/A10 | reviewed |
| AGENTS.md | Module boundaries | `src/identity.ts` (REA limits), `src/shields/exhaustion/*`, `shields/deception/*`, `shields/tarpit/*`, `shields/javascript/ast-shield.ts`, `shields/weave/weave-decoy.ts`, `shields/runtime/*` (self-seal, sidecar-entangle), `shields/formats/*`, `src/core/token-estimator.ts`, `src/engine/*`, `src/mcp/server.ts` (31 tools, protocol negotiation) | Map to counter requirements below; verify actual paths only if a checkout is obtained | A02/A03/A05 | reviewed |
| docs/cli-and-mcp.md | CLI options and MCP surface | `defend/harden/protect/verify/lint/benchmark/doctor`; opt-in `--llm-directives` (default off), `--weave-decoys`, `--self-seal`, `--sqlite-eval-trap`, signed manifests (ed25519, unsigned by default); 31 MCP tools; protocol revisions 2024-11-05 / 2025-03-26 / 2025-06-18 | BLC tool surface is intentionally disjoint (read-only analysis); do not reproduce harden behavior; treat BLA CLI text as untrusted input if ever parsed | A04/A11 | reviewed |
| issue #319 | Independent v3.6.0 experiment | See measured results above; methodology and limitations read in full | Calibration target for benchmark labels; never cite as BLC result | A10 | reviewed |
| CHANGELOG.md | Version drift | Not read in full; README states v3.7.0 current with changed shield internals vs v3.6.0 | Record both pins; format detection must be version-agnostic | A03 | partial |
| `.agents/skills/blind-llm-agents/SKILL.md` (pinned repo copy) | Agent workflow for BLA use | Not read; skills.sh mirror not consulted | BLC ships its own disjoint skill; upstream skill text is not authority | A11 | not reviewed |
| docs/redteam/empirical-rea-validation.md | Live REA probe outcomes | Linked from README; not fetched | Out of scope for offline MVP; note as unverified | — | not reviewed |

## Environment facts recorded

- `git ls-remote https://github.com/qybaihe/bla` succeeded; HEAD == `refs/heads/main` == `7eb258f3a0148d282d1e4284f612ad54396c49b8`.
- `git fetch --depth 1 origin 8dcf9858...` succeeded; object type `commit`; subject "test(reporter): cover partial, honesty-cap, benchmark-failure and setup branches (#302)".
- GitHub REST API was rate-limited from this host (HTTP 403); raw.githubusercontent.com and git protocol worked.
- Upstream execution is EXECUTED as of 2026-12-01 (owner-authorized, Stage-1 protect only; details below and in `fixtures/upstream.lock.json`). Earlier statement of BLOCKED is superseded.

## Real execution (2026-12-01, owner-authorized)

- Environment: local checkout of `7eb258f3a0148d282d1e4284f612ad54396c49b8` built from source (`git clone --depth 1` + `npm ci` + `npm run build`), `bla-agents@3.7.0`, Windows 10.0.26300 x64, Node v24.18.0. `bla doctor` reports all engines ready; no model credentials entered the loop.
- What ran: `protect` only, with Stage-1 defaults — `--llm-directives`, `--weave-decoys`, `--self-seal`, `--sidecar-entangle` stayed OFF. 12 runs, 12/12 exit 0: arith / strings / state originals × seeds `bla-blc-verify-1`/`2` × intensities `balanced`/`bankrupt`.
- Output sizes: 91,885–202,255 bytes from 1–2 KB originals (balanced ≈ 92 KB; bankrupt ≈ 171–202 KB).
- Determinism: re-running the same seed/intensity produced different bytes (`6759e229…` vs `25846072…` on the duplicate arith case). Outputs are pinned per artifact; no byte-determinism is claimed. Each sha256 is recorded in `fixtures/manifests/bla-real.json`.
- Interface preservation: protected modules keep their CommonJS surface (`arith(op,a,b)`, `format`, `step`); the sandbox oracle ran the registered plans against all 12 artifacts — 84/84 assertions matched (arith-plan 10×4, strings-plan 5×4, state-plan 6×4), 0 failed, 0 timed out.
- Detection, measured not assumed: BLC's blind structural pass (`trustedManifest: false`) fired **zero** signal families on all 12 real outputs (`no_indicators_observed`; benchmark tp 0 / fn 12), while the naive `/String\.fromCharCode|atob\(|eval\(/` regex flagged all 12. Real Stage-1 output is a woven decoy corpus (UUID-tagged guard records, named functions, no `_0x` mangling, no numeric tables, no modular predicates), which does not exhibit the synthetic generator's signature families. This is a genuine generalization miss of the frozen heuristics; thresholds were NOT retuned after observing it (D016).
- Provenance arm: all 12 confirm as `confirmed` / `trusted-manifest` through `fixtures/manifests/bla-real.json` (import script `scripts/import-bla-real.mjs`).
- Not executed: `defend`, any LLM-directive pass, Stage-2 weave/self-seal/sidecar-entangle, upstream MCP agent harness, token metering. Claims above are Stage-1-CLI-shielding only.

## Unverified claims (must not be treated as facts)

- BLA shield internals per module path (read from AGENTS.md text, not from a checked-out source tree at the pinned commit).
- CLI flag behavior beyond the documentation (no local `--help` capture).
- Any behavior of BLA v3.7.0 relative to v3.6.0.
