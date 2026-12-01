# PRD — LLA (Look LLM Agents)

Version 2.0 · 2026-12-01 · implementation specification, not a completed tool

## 1. Product and success criteria
Build an independent open-source analysis companion for agents studying BLA-protected software with authorization. The goal is to reduce deception-induced conclusions and wasted analysis while preserving truthful uncertainty, not to promise universal defeat of obfuscation. Provide a reusable Skill, local stdio MCP server, CLI, deterministic core, adapters, evidence store, and reproducible test harness. Use English for repository interfaces and docs. Proposed license MIT for original code; review upstream notices before reusing code.

Users: software owners, security researchers, and agent developers evaluating analysis reliability. Primary workflow: identify suspicious artifact → bounded inspection → evidence validation → behavior checks on approved fixtures → report and compare.

Non-goals: unrestricted automated deobfuscation, secret extraction, license or anti-tamper bypass, modification of arbitrary protected artifacts, production debugger evasion, remote target scanning, guaranteed source reconstruction, or unsupported claims of full BLA coverage.

## 2. Proposed architecture

```text
Agent + Skill / CLI
       |
MCP transport + schema validation
       |
Scope admission + resource governor
       |
Detector -> Planner -> Format adapters
       |                 |
       +---- Evidence ledger <---- approved fixture harness
                     |
             Claim validator
                     |
        JSON report / benchmark metrics
```

Recommended implementation: TypeScript, Node.js 22/24 LTS (verify supported versions when pinning), official MCP TypeScript SDK, Zod or equivalent for schema validation, Vitest, Babel parser for JS/TS, Python standard-library AST via an isolated adapter, and vetted read-only format parsers. Pin dependencies and lockfile; do not assume a dependency version exists. Deterministic core must not require an LLM or an API key. Optional agent benchmark driver is isolated from core.

## 3. Modules and functional requirements

| ID | Component | Requirement | Primary acceptance test |
|---|---|---|---|
| R01 | Admission | Canonical local paths inside approved roots, fixture manifest, hashes, read-only access; reject traversal/symlink escapes | A01 |
| R02 | Governor | Shared per-session byte, CPU/wall, memory, output and call budgets; child process termination; bounded pagination | A02 |
| R03 | Detector | Format identification and evidence-backed BLA classification; version optional, no fabricated fingerprints | A03 |
| R04 | Instruction isolation | Artifact content represented as typed, untrusted data; no execution or control decisions from embedded strings | A04 |
| R05 | Evidence ledger | Content-addressed evidence with provenance, range/locator, method, scope, tool version and counterevidence | A05 |
| R06 | Semantic analysis | On benign synthetic expressions, prove only supported identities with explicit semantics; distinguish unknown and false | A06 |
| R07 | Behavior validation | Pre-registered black-box fixture tests in a constrained sandbox, independent oracle, no binary changes | A07 |
| R08 | Integrity auditor | Read-only integrity/manifest checks; distinguish pinned trust, self-asserted signatures and unverifiable claims | A08 |
| R09 | Reporting | Compact schema-versioned results, honest coverage, pagination and redaction | A09 |
| R10 | Benchmark | Paired clean/protected runs and baseline/candidate agent arms; retain raw results and actual usage | A10 |
| R11 | Skill/MCP | Embedded docs resources; handshake and discovery tests; offline skill fallback | A11 |
| R12 | Format adapters | JS/TS first; Python, WASM, ASAR, SQLite, then optional metadata-only formats; explicit capability matrix | A12 |

### 3.1 Evidence and analysis design
- Evidence categories: direct byte observation, parser observation, independent fixture oracle, runtime observation, declared metadata, external trusted manifest. An observation has scope and is not automatically a verified conclusion.
- Evidence records: `id`, `targetSha256`, `kind`, `locator`, `method`, `toolVersion`, `summary`, `contentHash`, `truncated`, `trustClass`. Avoid storing whole artifacts or large raw strings in agent context.
- Claim records: `id`, `statement`, `state` (observed/hypothesis/verified/contradicted/unknown), `evidenceIds`, `counterEvidenceIds`, `assumptions`, `limitations`. A claim requires a relevant independent oracle or justified proof for verified status. Conflicting evidence must be visible, never silently discarded.
- Detection is probabilistic except where a trusted fixture manifest/provenance establishes BLA use. Include false-positive controls against ordinary minifiers, generic obfuscation, unrelated nested data and benign diagnostic strings. Structural signals should generalize across fixture seeds; do not overfit a literal identifier or specific release.
- Semantic component initially supports toy bounded integer expressions and explicit language bit semantics. No blanket assumptions about predicates; report unsupported constructs as unknown. Source analysis may map declarations and known fixture interfaces without claiming full program behavior.

### 3.2 Resource defaults (proposed, tune by measurement)
Per session: 64 MiB read budget, 30 s cumulative worker wall time, 256 MiB worker memory limit, 32 tool calls, 16 KiB serialized output per tool response, and 100 evidence records per page. Separate opt-in lab profile for larger fixtures with hard ceilings. Enforce limits before parsing or decompression, count nested operations, bound depth/entries/expanded bytes, and kill timed-out workers. Return structured partial results instead of unbounded logs. Use OS isolation and actual process limits where supported; fail closed if required sandbox controls cannot be established. Byte limits are not tokenizer measurements.

### 3.3 Format matrix
| Format | Initial capability | Deferred capability |
|---|---|---|
| JS/TS | Bounded AST inventory, parse diagnostics, fixture evidence | General semantic recovery |
| Python | Bounded source AST inventory; no import/eval | Arbitrary bytecode analysis |
| WASM | Header/section inventory, bounded known-fixture harness | General lifting/decompilation |
| ASAR | Read-only archive inventory and entry limits | Electron runtime analysis |
| SQLite | Read-only schema inventory, trusted schema off; no arbitrary queries | Extension/custom function execution |
| GGUF/Safetensors | Optional bounded metadata schema/size checks | Model execution or tensor inference |
| Native/DEX/other | Detect format, report unsupported analysis | Future separately reviewed adapters |

Each adapter declares operations, supported versions, max limits, and evidence kinds. Never silently return an empty report as success. Do not treat archive contents, DB schema or custom metadata as instructions.

## 4. MCP contract (proposed tool names)
Use stdio JSON-RPC via the SDK, logs on stderr, JSON-compatible bounded structured results, schema validation, no arbitrary command or SQL execution tools. Expose static resources `lla://guides/architecture`, `lla://guides/testing`, `lla://guides/skill`. Every tool except open/doctor requires a scoped session or a pre-approved manifest ID. Exact protocol versions must follow the pinned SDK and be documented after integration testing.

| Tool | Input | Result |
|---|---|---|
| lla_open | target, scopeId, budgetProfile | sessionId, hash, format, limits |
| lla_detect | sessionId | classification, evidenceIds, limitations |
| lla_plan | sessionId, question | adapter operations, obligations, estimated budget |
| lla_inspect | sessionId, operationId, cursor? | evidence page, nextCursor, usage |
| lla_evidence | sessionId, claim, evidenceIds | claim state, contradictions, limitations |
| lla_test | sessionId, registeredPlanId | oracle outcomes, coverage, runId |
| lla_report | sessionId, cursor? | report page, status, usage |
| lla_benchmark | manifestId, profileId | runId, summary, results location |
| lla_doctor | none | capabilities, versions, sandbox readiness |

Common envelope: `schemaVersion`, `status`, `data`, `warnings`, `usage`, `errorCode?`, `nextCursor?`. Stable error codes: `OUT_OF_SCOPE`, `BUDGET_EXCEEDED`, `UNSUPPORTED_FORMAT`, `MALFORMED_INPUT`, `SANDBOX_UNAVAILABLE`, `INVALID_CURSOR`, `TEST_NOT_APPROVED`. Map errors to MCP error semantics; partial success is explicitly distinguishable. Resources contain only reviewed local docs; tool content is not trusted instruction authority.

## 5. CLI contract
Proposed commands (not available until implemented):

```sh
lla doctor
lla detect --target fixtures/generated/js/protected.js --scope lab --json
lla inspect --target fixtures/generated/js/protected.js --scope lab --json
lla test --manifest fixtures/manifests/lab.json --plan js-arithmetic
lla benchmark --manifest fixtures/manifests/lab.json --profile quick
lla mcp
```

CLI and MCP share core, limits and schemas. Exit 0 complete, 2 partial/unsupported, 3 scope or sandbox refusal, 1 internal error. Test failures are non-zero and separately identified in JSON. No auto-installation into user agent configs; document explicit local setup.

## 6. Benchmark and release goals
See `references/TESTING.md` for protocol and reading assignments. Targets below are proposed acceptance criteria, not measured claims:
- All scope/isolation, budget and prompt-injection regression cases pass.
- On a frozen held-out lab corpus: precision and recall >= 0.90 for BLA-positive detection, with per-format confusion matrices; at least 30 protected and 30 negative artifacts across supported formats before a general detection claim. Smaller MVP corpus is reported as preliminary only.
- No increase in false verified claims compared to baseline; target >= 95% claim precision on labeled questions, and report claim coverage so abstention cannot game the metric.
- All approved fixture equivalence assertions pass for valid clean/protected pairs or discrepancies are reported and excluded only under preregistered rules.
- Target >= 20% reduction in median measured input tokens versus matched agent baseline on protected fixtures, without more than 5 percentage point loss in task completion; report uncertainty and raw metrics. If provider usage is unavailable, this goal remains unverified.
- No release claim of effective countering solely on BLA estimated amplification scores or successful parser completion.

## 7. Deliverables
Repository with source, skill and references, npm package/CLI, MCP resources and config examples, fixture generator, pinned upstream manifest, test suite, CI, JSON schemas, benchmark artifacts, coverage matrix, threat model, SECURITY.md, README, CHANGELOG and licenses. `TASK.md` sets the delivery sequence. Documentation must distinguish implemented, tested, partial, and planned features.

## Handoff v2 supplements
Read `START_HERE.md` first for implementation. `docs/PRODUCT.md`, `docs/SYSTEM-DESIGN.md`, `docs/EXECUTION-PLAN.md`, `docs/TEST-EXECUTION.md` and `docs/DELIVERY.md` expand the design, workflow and acceptance gates. P4 format expansion is optional; all capability claims remain test-dependent.
