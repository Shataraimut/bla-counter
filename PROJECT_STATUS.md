# Project status

Status: MVP COMPLETE + static unseal + loader-eval + recovery and REA bridge — synthetic corpus, real-BLA corpus (owner-authorized bla-agents 3.7.0 Stage-1), sealed-container chain incl. runtime-derived keys (EXE-prefixed ASAR/ZIP/raw → decrypt → derived fixture → test → recover, A15), and counterfactual recovery over all 12 real artifacts (slices 6.0–30.7% of original, plan 84/84 on slices). Blind-detection miss on real artifacts recorded, thresholds not retuned (D016)
Workspace root: `D:\mmmm\bla-counter` (chosen because `D:\mmmm` is occupied by unrelated user work; nothing outside this directory was modified)
Environment: Windows 10.0.26300 x64 · Node v24.22.1 · npm 11.x · TypeScript strict · npm exact pins (package-lock.json)
Last gate run: 2026-12-01

| Work package | State | Command / evidence path | Exit code / counts | Blocker / next action |
|---|---|---|---|---|
| P0.1 | PASS | this file; local git repo | 0 | — |
| P0.2 | PASS | docs/upstream-review.md; fixtures/upstream.lock.json | 0 | Upstream execution BLOCKED by policy (no credentials/spend) |
| P0.3 | PASS | docs/threat-model.md; DECISIONS.md D001–D011 | — | — |
| P1.1 | PASS | src/core/schemas.ts, package.json | `npm run typecheck` 0 | — |
| P1.2 | PASS | src/core/admission.ts, budget.ts, sessions.ts, evidence.ts, claims.ts, cursor.ts, report.ts | unit tests 29/29 | — |
| P1.3 | PASS | src/core/detector.ts, planner.ts, service.ts | detector tests incl. both splits | — |
| P1.4 | PASS | tests/unit/schemas.test.ts | envelope round-trip + hash repro | — |
| P2.1 | PASS | src/adapters/{javascript,python,wasm,asar,sqlite,registry}.ts | adapters tests green | — |
| P2.2 | PASS | src/verification/oracle.ts; sandbox/fixture-worker.mjs | arith 10/10 protected; mutant detected | — |
| P2.3 | PASS | src/verification/harness.ts | loop timeout 1 timedOut, worker killed | — |
| P2.4 | PASS | src/verification/integrity.ts | A08 matrix 4/4 distinct | — |
| P2.5 | PASS | docs/upstream-review.md (Real execution); fixtures/upstream/bla-3.7.0/ (PROVENANCE.json); fixtures/upstream.lock.json EXECUTED | 12/12 protect runs exit 0 (imported by scripts/import-bla-real.mjs) | Stage-1 protect only; no LLM directives/weave/self-seal; no byte determinism |
| P3.1 | PASS | src/core/service.ts (ten operations incl. unseal) | lifecycle test green | — |
| P3.2 | PASS | src/cli/main.ts | exit codes 0/2/3/4 verified | — |
| P3.3 | PASS | src/mcp/server.ts | real stdio Client handshake, 11 tools, 3 resources | — |
| P3.4 | PASS | scripts/build-skill.mjs; skills/bla-counter/ | manifest hashes verified | — |
| P4.1 | PARTIAL | src/adapters/python.ts | line inventory only | Python AST deferred |
| P4.2 | PASS | src/adapters/wasm.ts, asar.ts, sqlite.ts | invalid fixtures fail soft | — |
| P4.3 | DEFERRED | — | — | safetensors/gguf metadata adapters not implemented (detect-only) |
| P5.1 | PASS | `npm run benchmark:quick` | evaluated 20, offline-mock, tokens null | — |
| P5.2 | PASS | fixtures/manifests/bla-real.json; reports/run-bla-real.jsonl; reports/benchmark.md corpus B | evaluated 12; provenance confirmed 12/12; oracle 84/84; blind BLC fn 12 vs naive tp 12 (recorded honestly) | — |
| P5.3 | DEFERRED | — | — | Requires explicit cost authorization; not requested |
| P2.6 | PASS | src/recovery/recover.ts; sandbox/recover-worker.mjs | A14: 2 real artifacts recovered, plan 10/10 on slices | — |
| P2.7 | PASS | src/unseal/{containers,decrypt,unseal,loader-eval}.ts; sandbox/unseal-loader-worker.mjs | A15: 4 container/cipher cases incl. runtime-derived key unseal with digest confirmation; tamper refused | Keys computed outside the loader out of reach; ZIP64 unsupported |
| P5.4 | PASS | reports/recovery.md; reports/recovery.jsonl; scripts/recover-all.mjs | 12/12 artifacts recovered, every slice re-verified by plan | — |
| P6.3 | PASS | docs/rea-integration.md; DECISIONS D017/D018 | combined BLC+REA MCP config + workflow documented | REA pinned, not executed here |
| P6.1 | PASS | README.md, SECURITY.md, LICENSE, CHANGELOG.md | — | — |
| P6.2 | PASS | .github/workflows/ci.yml | config committed (not executed here) | Verify on push |

## Validation summary
All gates: 88/88 tests green (unit 36, adversarial 14, integration 38)
A01–A15: see reports/test-summary.md (A13 covers 12 real upstream Stage-1 artifacts end to end; A14 covers counterfactual recovery; A15 covers the sealed-container chain)
Benchmark (offline-mock): synthetic 20 evaluated — BLC tp 8 fp 0 tn 12 fn 0; naive identical. Real corpus 12 evaluated — BLC blind tp 0 fn 12 (no_indicators_observed); naive tp 12; provenance arm confirms 12/12
Real BLA execution: EXECUTED 2026-12-01 (owner-authorized, Stage-1 protect, no credentials); evidence in fixtures/upstream/bla-3.7.0/PROVENANCE.json
Recovery (real corpus): 12/12 ok — 1,655,599 → 263,720 bytes (15.9%), 15,516 deletions, 84/84 plan assertions still match on the slices, 255.7 s total wall (reports/recovery.md, reports/recovery.jsonl)
Sealed chain (synthetic): 4 container/cipher cases (asar+GCM, asar+GCM runtime key, zip+CBC, raw+XOR) — digest-confirmed decrypt, oracle 10/10 on derived plaintext, recovered slice smaller with module.exports, original bytes unchanged; tampered copy refused UNSUPPORTED_FORMAT incl. through the loader-eval route (A15, D019/D020)
Live agent benchmark: not run (not requested; DEFERRED); REA pinned in docs/rea-integration.md, not executed here

## Gate evidence (2026-12-01)
```
npm run build            -> tsc clean
npm run typecheck        -> clean (src + tests)
npm run lint             -> clean
npm test                 -> 11 files, 50/50 passed
npm run test:integration -> 10 files, 38/38 passed
npm run fixtures:generate-> 48 entries / 56 files; deterministic regeneration
npm run benchmark:quick  -> status ok, offline-mock, evaluated 20
npm run build:skill      -> 5 files packaged; skill hash test green
scripts/recover-all.mjs  -> 12/12 ok, 84/84 plan assertions on slices (ALL OK)
```

## Resume note
Last changed files: src/unseal/{containers,decrypt,unseal,loader-eval}.ts, sandbox/unseal-loader-worker.mjs, src/core/service.ts, src/core/schemas.ts, src/fixtures/generate.ts, tests/integration/{unseal,mcp}.test.ts, docs/rea-integration.md, DECISIONS.md (D017–D020)
Next exact task: none pending. Sealed → source chain complete end to end, including runtime-derived keys. Open follow-ups: Stage-2 (weave/self-seal/sidecar) artifacts not yet measured against this stack; loaders whose key derivation lives outside evaluable JS are out of reach; ZIP64 unsupported; REA execution requires an agent harness; blind-detection tuning needs a fresh unobserved holdout first (D016).
