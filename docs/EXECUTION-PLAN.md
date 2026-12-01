# Execution plan — dependency-ordered work packages

Use this file as the gate index; `TASK.md` provides the detailed checklist. No phase is complete until its mandatory gate is demonstrated. The owner has delegated ordinary engineering choices, not changes in scope, budget or publication. Record decisions and blockers. Work on one vertical slice at a time.

| ID | Depends on | Work package | Required artifact and acceptance |
|---|---|---|---|
| P0.1 | none | Workspace, environment and scope review | PROJECT_STATUS, DECISIONS, tools/version check; no unrelated modifications |
| P0.2 | P0.1 | Upstream reading, pin and attribution | docs/upstream-review.md and fixtures/upstream.lock.json, real commit/package checksum or blocked status |
| P0.3 | P0.1 | Architecture decisions and test map | threat model, dependency pins, fixture and oracle design, traceability table |
| P1.1 | P0.3 | Strict TS project, schemas and session API | build/typecheck succeed; schema unit tests |
| P1.2 | P1.1 | Scope admission and read-only target handles | A01 pass, including path escapes and unchanged hashes |
| P1.3 | P1.2 | Parent-controlled governor, worker lifecycle, report cap | A02/A09 pass including shared budget, timeout and bounded errors |
| P1.4 | P1.3 | Evidence ledger and claims | A04/A05 pass including contradiction and cross-session rejection |
| P2.1 | P1.4 | JS/TS inventory and fixture generator | clean JS and synthetic adversarial fixtures parsed within limits; A12 JS pass |
| P2.2 | P2.1 | Detection and planner | A03 synthetic/blind tests; unsupported operations explicit |
| P2.3 | P2.2 | Toy semantic oracle and registered sandbox harness | A06 pass; A07 pass on supported sandbox or blocked; independent mutation control |
| P2.4 | P2.3 | Read-only manifest/integrity audit | A08 pass; no target changes |
| P2.5 | P0.2, P2.4 | Real upstream-protected synthetic fixture integration | reproducible pinned generation and clean/protected preflight; A03/A07 upstream cases or blocked |
| P3.1 | P2.4 | CLI | CLI integration tests and exit semantics; offline workflow usable |
| P3.2 | P3.1 | MCP transport and tools/resources | nine contracts, real handshake, scope/limit parity, A11 |
| P3.3 | P3.2 | Portable Skill and installation docs | packaged canonical references, fallback test, verified client example |
| P4.1 | P3.3 | Python and WASM inventory | A12 per adapter, or explicitly deferred |
| P4.2 | P4.1 | ASAR and SQLite inventory | A02/A12 per adapter, or explicitly deferred |
| P4.3 | P4.2 | Optional metadata and format detection | bounded metadata-only coverage or deferred |
| P5.1 | P3.3 | Offline benchmark harness and metrics | A10, JSONL outputs, failure retention and correct null handling |
| P5.2 | P2.5, P5.1 | Frozen upstream lab corpus benchmark | per-family/version results, actual fixtures and oracle logs or blocked |
| P5.3 | P5.2 | Optional real agent experiment | explicit cost authorization + telemetry; actual paired results or not run |
| P6.1 | P3.3, P5.1 | Clean-install CI and final docs | all mandatory offline tests, CI config, actual run logs |
| P6.2 | P6.1 | Release assessment | capabilities.json, benchmark report, limitations and reproducibility; no unsupported claims |

## Phase gates and priorities
P0 research may be partially blocked by network; do not let missing upstream access prevent synthetic offline development. Do not create a fake upstream lock. P1 is foundational: do not implement format adapters before scope and governor tests. P2 must prove one JS/TS path end to end before expanding. P3 exposes the same core through MCP and CLI; do not duplicate logic. P4 is optional expansion, lower priority than testing and documentation. P5 must distinguish simulated, upstream fixture and live agent experiments. P6 is packaging, not permission to publish.

Offline MVP requires P0.1/P0.3, P1, P2.1–P2.4 (sandbox-dependent cases may be explicitly unavailable, and execution then disabled), P3, P5.1 and P6. A BLA-specific empirical validation claim also requires P0.2/P2.5/P5.2. A live agent effectiveness claim also requires P5.3. Optional adapters require their own tests. A blocked mandatory gate yields a partial deliverable, not a passed release. If P4 blocks, proceed to independent P5 work.

## Definition of done per work package
1. Implement real behavior and tests for the stated requirement, including a negative case.
2. Run narrow tests, then relevant integration tests. Record exact command, exit code, pass/fail/skip counts and report path.
3. Update status and decision records, and link changed files to requirement and test IDs.
4. Re-run dependent gates when contract changes. No silent scope expansion or skipped tests to turn CI green.
5. Leave the next task and reproduction command if interrupted.
