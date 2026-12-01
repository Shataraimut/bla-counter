# Engineering decisions

For each decision: ID, date, status, context, options, choice, rationale, tradeoffs, affected requirements/tests, evidence, revisit trigger. Requirements are never silently reduced here; deviations that make a gate stricter or narrower are stated explicitly.

## D001 — Project root
Date: 2026-12-01. Status: accepted.
Context: `D:\mmmm` contains unrelated user work (AGENTS.md, README.md, reference/, setup/). START_HERE step 1 requires a separate root when the directory is occupied.
Choice: `D:\mmmm\lla`, own git repository.
Evidence: `ls D:\mmmm`; this is the only directory created.

## D002 — Runtime pin
Date: 2026-12-01. Status: accepted.
Context: PRD asks for Node 22/24 LTS, verify supported versions.
Choice: Node >= 24.0.0 (tested on v24.18.0), npm 11.16.0. `node:sqlite` (experimental flag surface) is used only by the SQLite adapter and the fixture generator; the adapter fails closed if the module errors.
Revisit: when Node 24 EOL or a Node 26 LTS pin is chosen.

## D003 — Dependencies
Date: 2026-12-01. Status: accepted.
Choice: exact-pinned `zod`, `@babel/parser`, `@modelcontextprotocol/sdk`; dev: `typescript`, `vitest`, `@types/node`, `eslint`, `typescript-eslint`, `ajv`. Versions recorded in package-lock.json (the lockfile is the pin). MIT license for original code.
Revisit: security advisory or MCP SDK breaking change.

## D004 — Sandbox model
Date: 2026-12-01. Status: accepted.
Context: PRD requires a constrained sandbox and permits disabling execution paths when isolation cannot be proven.
Choice: fixture execution happens in a child Node process using the permission model (`--permission --allow-fs-read=<fixture>`) plus `node:vm` evaluation with per-call timeouts, hash pinning and parent-side kill. Only manifest-registered, generator-produced fixtures may run. Residual risk documented in docs/threat-model.md: vm is not a hardened security boundary; network blocking is by construction (no primitives exposed in the vm context), not by OS enforcement. `lla_doctor` reports sandbox readiness honestly; tests can force `sandboxUnavailable` and the harness then refuses with `SANDBOX_UNAVAILABLE`.
Revisit: when a container/VM backend is available, or when executing non-generated fixtures is requested (currently out of scope).

## D005 — Error code extension `TARGET_CHANGED`
Date: 2026-12-01. Status: accepted.
Context: PRD lists eight stable codes and requires hash re-checks; a target that changes between operations needs a distinguishable refusal. Mapping it to `MALFORMED_INPUT` would be misleading.
Choice: add `TARGET_CHANGED` (and `SANDBOX_UNAVAILABLE` is used for disabled execution). All other codes are exactly the PRD set. This extends, not reduces, the contract; schemas document the closed enum.

## D006 — CLI exit code for executed-test failure
Date: 2026-12-01. Status: accepted.
Context: PRD specifies 0 complete, 2 partial/unsupported, 3 scope/sandbox refusal, 1 internal error, and says test failures are non-zero and separately identified in JSON.
Choice: executed test failure exits 4, distinguished in JSON (`status: "ok"` with `data.failed > 0` would be ambiguous, so `lla test` returns exit 4 and the envelope status `partial` with a warning). CI treats 4 as failure. Documented in README.
Revisit: if a wrapping harness needs different codes.

## D007 — Scope registry semantics
Date: 2026-12-01. Status: accepted.
Choice: host-owned JSON files in `scopes/` (override `LLA_SCOPES_DIR`). A relative `approvedRoot` resolves against the scope file's directory. `enabled: false`, missing authorizationReference, or an empty targets list combined with a disabled scope refuses admission. Scope content is hashed at admission and re-verified before every operation; edits mid-session refuse with `OUT_OF_SCOPE`. Targets inside the root are allowed unless `targets` is non-empty, in which case it is an allowlist of root-relative paths.
Revisit: multi-root scopes.

## D008 — Upstream strategy
Date: 2026-12-01. Status: accepted.
Context: Network was available for reading upstream (git + raw HTML). Running BLA to generate genuinely protected fixtures requires installing it, model credentials and spend authorization that this environment does not have.
Choice: record real commit/package pins (P0.2 PASS); mark P2.5/P5.2 BLOCKED; use clearly labeled synthetic "BLA-like" fixtures produced by this project's generator for all detection/benchmark numbers. No upstream integration or live claims are made anywhere.

## D009 — Detection thresholds frozen before scoring
Date: 2026-12-01. Status: accepted.
Choice: blind classifier uses six structural signal families (string-table decode, opaque modular predicates, dead/unreferenced code density, hex-mangled identifiers, diagnostic-injection text, entropy-coded literals). `suspected` requires >= 2 independent families with at least one structural transform family (string table / opaque predicates / dead code). A lone diagnostic string (declaration-only evidence) cannot reach `suspected`; that is the false-positive control for ordinary comments and metadata. Thresholds are constants in `src/core/detector.ts`, frozen before the holdout seed was ever evaluated. Labels live in the manifest, never in classifier input.

## D010 — Cursors and pagination
Date: 2026-12-01. Status: accepted.
Choice: cursor = base64url(payload) + "." + HMAC-SHA256(sessionSecret, payload), payload = {sessionId, queryHash, page, snapshot}. Cross-session replay fails HMAC; forged payload fails HMAC; a stale snapshot returns the same frozen page (pagination is stable), while a cursor for a different query hash is rejected with `INVALID_CURSOR`. No refund of budget through pagination.

## D011 — Report budget behavior
Date: 2026-12-01. Status: accepted.
Choice: every tool response is serialized and capped at 16 KiB (default profile). When a page would exceed the cap, the response is status `partial` with a warning and the page contains only complete records that fit. Final reports reserve their own small cap so a report is always producible even after inspection budget is exhausted.

## D012 — Python / WASM / ASAR / SQLite adapter scope
Date: 2026-12-01. Status: accepted.
Choice: WASM (section/export inventory), ASAR (bounded header/entry inventory), SQLite (fixed read-only `sqlite_master` query via `node:sqlite`) are implemented with bounded parsers and tests. Python uses a bounded structural line inventory (no AST execution, no imports) and is labeled `partial` in the capability matrix; a real `ast` adapter is deferred. Native/DEX/other formats get detection + `UNSUPPORTED_FORMAT` only.
Revisit: P4.1 expansion with a reviewed Python AST worker.

## D013 — Growth detected via hash-recheck ceiling maps to TARGET_CHANGED
Date: 2026-12-01. Status: accepted.
Context: `verifyTargetUnchanged` re-hashes with a `byteSize + 1` cap. A file that grew
after admission tripped `BUDGET_EXCEEDED` inside the hash routine, surfacing the wrong
error code (an error, not a refusal) for what is really tampering.
Choice: a `BUDGET_EXCEEDED` raised by the re-hash means the file exceeds the admitted
length — that is evidence of change. It is rethrown as `TARGET_CHANGED` (refused). Any
other hash failure passes through unchanged.

## D014 — Envelope fitting downgrades ok to partial when data is truncated
Date: 2026-12-01. Status: accepted.
Context: A02 requires correct partial/error status when output is bounded. Dropping the
payload or shortening a page while returning `status: "ok"` misreports the response.
Choice: `fitEnvelope` flips `ok` to `partial` when (a) data was dropped whole or (b) the
page was shortened by the halving pass, with an explanatory warning. Detail stripping
alone leaves `ok` (record content unchanged, field removed with warning).

## D015 — MCP server is directly runnable and importable
Date: 2026-12-01. Status: accepted.
Context: the A11 test spawns `node dist/mcp/server.js` directly (typical client-config
shape). An import-only module exits immediately, closing stdio.
Choice: `src/mcp/server.ts` self-starts `startMcpServer()` only when
`import.meta.url === pathToFileURL(process.argv[1]).href`; importing it (from the CLI
`mcp` command or tests) does not auto-start. Errors go to stderr; stdout stays protocol-only.

## D016 — Real-BLA corpus imported; blind thresholds stay frozen after a measured miss
Date: 2026-12-01. Status: accepted.
Context: an owner-authorized local run of upstream `bla-agents@3.7.0` Stage-1 `protect`
produced 12 real artifacts (`fixtures/upstream/bla-3.7.0`, provenance recorded). The
frozen blind heuristics (D009) fired no signal families on any of them (`no_indicators_observed`,
benchmark fn 12), while the naive regex caught all 12. Provenance confirmation and the
sandbox oracle both behaved as designed (12/12 confirmed, 84/84 assertions matched).
Choice: (1) labels live in `fixtures/manifests/bla-real.json`, written by
`scripts/import-bla-real.mjs` from executed commands and pinned hashes, never edited to
match classifier output; (2) `trustedManifest` provenance generalizes to any manifest
entry with `protectedBy !== "none"` on a JavaScript target; (3) the blind miss is
published as measured in reports/benchmark.md and reports/test-summary.md; (4) detection
thresholds are NOT retuned against this corpus after seeing its labels — that would turn
the evaluation into training data. Any future tuning needs a fresh holdout whose labels
have not been observed.

## D017 — Counterfactual recovery replaces static slicing as the slice method
Date: 2026-12-01. Status: accepted.
Context: dependency-closure slicing of bla-agents 3.7.0 Stage-1 output is too weak — the
payload calls decoy gates, so closure retains most of the woven corpus (measured: 90/97
top-level statements kept on a first prototype). The woven decoys are behaviorally dead:
the payload ignores their results.
Choice: recovery eliminates statements by counterfactual behavioral testing, never by
reachability. Candidates (top-level statements plus nested statements/declarations, with
export assignments and export-named declarations protected) are evaluated inside the same
`--permission` sandbox worker used for testing: a deletion survives only when every case
in a differential grid (registered plan assertions first, then numeric/empty-string probes
within a fixed cap) produces byte-identical serialized output. Acceptance is greedy and
cumulative against the evolved base, retried across rounds until no candidate passes, and
the final slice is re-verified against the full registered plan plus export-binding
presence. Equivalence claims are bounded to the grid; the plan re-verification is the
contract. Originals are never modified; slices are new files under `out/recovery/` with
`recovery-slice` evidence.

## D018 — REA is integrated as a downstream consumer of the recovered slice
Date: 2026-12-01. Status: accepted.
Context: REA (`rea-agents@7.0.0`, MIT) is a general-purpose reversing MCP; upstream
evidence (BLA issue #319) shows its default static analysis is stopped by stage-1 woven
output. Running it on the raw artifact spends context on the decoy corpus.
Choice: LLA stays the admission/verification authority; recovery produces the
behavior-verified slice; REA analyzes the slice for semantic reconstruction; the slice is
re-verified against the oracle after reconstruction. The combined MCP config and workflow
are documented in `docs/rea-integration.md`. REA itself is not executed inside this
repository's gates — its facts are pinned (version, integrity, license), not runtime
claims. Stage-2 protections remain untested by this stack.

## D019 — Unseal is static, key material comes from the artifact itself
Date: 2026-12-01. Status: accepted.
Context: the target shape is an executable that ships a sealed JavaScript payload — an
EXE prefix wrapping ASAR/ZIP/raw containers whose contents are AES/XOR/RC4 ciphertext —
with loader code that embeds the decryption key and the expected plaintext sha256. Any
dynamic approach (running the loader, hooking, dumping memory) would execute untrusted
code and trip the integrity checks on the binary under analysis.
Choice: unseal never executes or modifies the sealed binary. (1) Containers are located
structurally: ASAR pickles by header magic (scan inside any prefix), ZIP by EOCD with
prepended-bytes offset-shift tolerance, raw blobs by the `#LLA-SEALED#` marker; no
disassembly, no PE section parsing. (2) Key material and declared digests are harvested
from loader text embedded in the artifact itself — hex/base64 literals, `Buffer.from`
calls, ASCII/UTF-16LE strings, capped at 32 keys and 64 digests — and no external key
source is accepted. (3) Each ciphertext is tried against AES-256/128-GCM,
AES-256/128-CBC, RC4 and repeating-XOR in-process; a plaintext is accepted only on a
declared-digest match, or, absent a digest, on structural validation (valid UTF-8, ≥90%
printable, ≥3 JS signals). The loader text itself is classified (`loader` vs
`plaintext-js`) so the encrypted container, not the loader, is what gets tested. (4) The
recovered plaintext is registered as a host-owned derived fixture
(`out/unsealed/<id>/manifest-entry.json`, single entry bound to the plan and to the
plaintext sha256) only when the plan named at unseal time already exists; the file then
flows through the existing test/recover path with zero special-casing, and the service
manifest cache is invalidated. Because the binary is only read, embedded integrity
checks remain intact on disk — the recovered source is verified behaviorally by the
oracle rather than by neutralizing any check. Limits, recorded honestly: embedded key
material is required (no brute force); loader text is read only in ASCII/UTF-16 form
(no code deobfuscation); ZIP64 archives are unsupported; an encrypted blob with neither
a declared digest nor JS-structural plaintext is refused rather than guessed.

## D020 — Runtime-derived keys are captured by sandboxed loader evaluation
Date: 2026-12-01. Status: accepted.
Context: a self-sealing loader may not embed the key as a literal; it derives it at
startup (hash of a seed, concatenation, slicing). The static harvest in D019 only sees
literals, so those containers fail even though the loader text contains everything
needed to reproduce the derivation.
Choice: when static attempts produce no acceptable plaintext and the artifact carries
both loader text and ciphertext blobs, `lla_unseal` evaluates the loader itself inside
the same sandbox posture used for testing: a `node --permission` child
(`sandbox/unseal-loader-worker.mjs`) with per-file read grants (worker + request only),
a vm script timeout, a `require` whitelist (crypto/buffer/zlib/path), stubbed `fs` that
serves only the artifact's own ciphertext blobs, no network surface, no child
processes, and no write grants. key/iv are captured at the `createDecipheriv` boundary
and decrypted output is collected from the wrapped decipher, so whatever derivation the
loader performs is observed without deobfuscating it. Captured plaintext and captured
keys feed the same acceptance gate as the static path (declared digest, else structural
validation), and the derived fixture/registration flow is unchanged. The sealed binary
is never executed as a whole and never modified; only the loader text runs, inside the
sandbox. Limits: synchronous loaders that reach decryption through `require`d crypto
(loaders that compute the key inside native helpers or separate unsandboxed processes
are out of reach); eval budget is one 5 s vm call plus worker wall guard;
loaders that never drive `final()` yield keys only, which are then tried against the
blobs with the standard scheme list. Measured on the runtime-key fixtures (A15):
structure and digest match both hold, and the tampered container is still refused with
`UNSUPPORTED_FORMAT` through the eval route.

## D021 — Renamed to LLA (Look LLM Agents); SQLite fixture made canonical
Date: 2026-12-02. Status: accepted.
Context: the project publishes as `lla` — the name says what it does (look at LLM
agents) and reads as an instrumentation tool rather than an adversary of its users.
Separately, CI exposed a real determinism bug: `toy.sqlite` was written fresh by
`node:sqlite` at generation time, and SQLite page bytes vary across bundled library
versions, so the committed manifest could not match a regeneration on another Node
build — both CI legs failed the reproducibility gate on exactly those two hashes.
Choice: one breaking rename across the whole surface (package `lla`, binary `lla`, MCP
tools `lla_*`, resources `lla://`, env vars `LLA_*`, sealed-blob marker `#LLA-SEALED#`)
with no compatibility shims — 0.3.0 had no external consumers, so carrying both names
would only slow the surface down. Historical seed labels that record what was actually
executed (`bla-blc-verify-*` in `fixtures/upstream.lock.json` and `PROVENANCE.json`)
are intentionally left untouched: provenance records are facts, not branding. The
SQLite fixture is now a committed canonical file (`fixtures/canonical/toy.sqlite`)
copied verbatim by the generator, restoring cross-platform manifest reproducibility.
The rename does not touch references to `bla-agents` / BLA-the-analyzed-technique.
Consequences: bump to 0.4.0 and move `TOOL_VERSION` together with the lockfile; the CI
reproducibility gate now compares the regenerated manifest with the committed one on
both OS legs; dependabot ignores semver-major bumps because pins are exact and bumped
deliberately.
