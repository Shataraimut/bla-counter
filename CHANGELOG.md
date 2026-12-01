# Changelog

## 0.4.0 — 2026-12-02
Renamed to LLA (Look LLM Agents) — one breaking surface refresh, plus the fixture
determinism fix that CI exposed.

- Package, CLI binary and MCP server renamed `bla-counter`/`blc` → `lla`
  (`lla_open` … `lla_doctor`, resources `lla://guides/…`, env vars `BLC_*` → `LLA_*`,
  raw sealed-blob marker `#LLA-SEALED#`). No compatibility shims (D021).
- Fixture determinism: the toy SQLite fixture is copied byte-for-byte from the
  committed canonical file (`fixtures/canonical/toy.sqlite`) instead of being written
  by `node:sqlite` at generation time — SQLite page bytes vary across bundled library
  versions, which made the committed manifest impossible to reproduce on another Node
  build. `fixtures/manifests/lab.json` now regenerates identically on Ubuntu and
  Windows.
- Dependabot ignores semver-major bumps for npm and GitHub Actions; pins are exact and
  bumped deliberately.

## 0.3.0 — 2026-12-01
Loader-eval unseal: self-seal loaders whose key is derived at runtime. TOOL_VERSION 0.3.0.

- `lla_unseal` gains a second decryption route for sealed containers whose static key
  harvest fails: loader text found inside the artifact is evaluated inside the existing
  permission-model sandbox (`sandbox/unseal-loader-worker.mjs` — `node --permission`
  child, vm timeout, stubbed `fs` that only serves the artifact's own ciphertext blobs,
  `require` whitelist, no network, no child processes), and key material is captured at
  the `createDecipheriv` boundary — so any derivation the loader performs (hash,
  concat, slice) is observed without deobfuscation. Captured plaintext and captured keys
  both feed the same acceptance gate as the static path: declared-digest match, or
  structural validation (UTF-8, ≥90% printable, ≥3 JS signals). The sealed binary itself
  is still never executed and never modified.
- New sealed fixtures: `dev/hold-arith-runtime-sealed.bin` — EXE-prefixed ASAR whose
  loader derives the AES-256-GCM key via `createHash("sha256")` from an embedded seed,
  so literal-harvest decryption fails by construction and only loader-eval recovers it.
  Lab manifest: 48 entries / 56 files.
- `lla_unseal` envelope gains `loaderEval {status, calls, keysCaptured}`; ledger method
  distinguishes `static-container-unseal` from `static-container-unseal+loader-eval`.
  A15 covers the runtime-key case end to end (unseal → derived fixture → oracle 10/10 →
  recovery slice), and the tampered-container refusal now also exercises the eval route.
- Suite: 88/88 tests green (unit 36, adversarial 14, integration 38); A15 now four
  container/cipher cases.
- DECISIONS D020 (loader-eval method and sandbox posture).

## 0.1.0 — 2026-12-01
First complete offline MVP.

- Deterministic core: scope admission with realpath containment and hash re-verification,
  budget governor (calls/bytes/wall), HMAC cursor pagination, content-addressed evidence
  ledger, evidence-kind claim validation, bounded envelope fitting.
- Detection: six structural signal families, `suspected` requires two families; lone
  diagnostic text cannot confirm. `confirmed` reserved for trusted manifest provenance.
- Adapters: JavaScript (Babel inventory, strings/comments, parse diagnostics), Python
  (line inventory, partial), WASM (sections/exports), ASAR (bounded header), SQLite
  (read-only `sqlite_master`), ed25519 manifest integrity audit with host-pinned keys.
- Sandbox: `node --permission` child + vm timeout + hash pin; registered plans only;
  tamper detection (`TARGET_CHANGED`), fail-closed when unavailable.
- Interfaces: CLI (7 commands, exit codes 0/1/2/3/4), MCP stdio server (9 tools,
  3 resources, direct-run entry), portable `skills/lla` package with hash manifest.
- Fixtures: deterministic generator (seeds 1337/9001), 40 manifest entries / 49 files,
  independent oracles, mutant and timeout cases, signed-manifest matrix. Plus a real
  corpus: 12 owner-authorized `bla-agents@3.7.0` Stage-1 `protect` outputs imported under
  `fixtures/upstream/bla-3.7.0` with `PROVENANCE.json` and `fixtures/manifests/bla-real.json`.
- Tests: 75/75 green — unit 29, adversarial 14, integration 32 (A01–A13 coverage in
  reports/test-summary.md).
- Benchmark: offline-mock, 20 evaluated (non-JS 8, unknown-label 12 excluded),
  tokens recorded as null. Real corpus measured: provenance 12/12 confirmed, oracle
  84/84 matched, blind structural pass 0/12 (recorded honestly; thresholds not retuned —
  D016).
- Docs: README, SECURITY, LICENSE (MIT), DECISIONS D001–D016, reports/.

## 0.2.0 — 2026-12-01
Static unseal + counterfactual recovery + REA bridge. TOOL_VERSION 0.2.0.

- `lla unseal` (CLI), `lla_unseal` (MCP tool, eleven tools total), operation id
  `unseal`, evidence kind `container-map`: static unsealing of executable-shaped
  containers. The extractor locates ASAR pickles (including inside an EXE prefix), ZIP
  archives (EOCD + central directory, stored and deflate entries, tolerant of prepended
  bytes) and `#LLA-SEALED#` raw blobs; keys and declared sha256 digests are harvested
  from loader text embedded in the artifact itself (hex/base64 literals, `Buffer.from`
  calls, printable/UTF-16 strings — 32 candidates max, no external key source);
  candidate ciphertexts are tested against AES-256/128-GCM, AES-256/128-CBC, RC4 and
  repeating-XOR, and a plaintext is accepted only on a declared-digest match or on
  structural validation (UTF-8, ≥90% printable, ≥3 JS signals). Recovered modules with
  a confirmed digest are the strongest evidence the decryption is exact.
- Unseal is fully static: the sealed binary is never executed or patched, so embedded
  encryption and integrity checks remain untouched on disk; the recovered plaintext is
  verified behaviorally by the registered oracle instead of trusting loader logic.
  Output lands in `out/unsealed/<derived-id>/` with a single-entry derived manifest
  (`manifest-entry.json`) that binds the plaintext hash to the plan; the derived file is
  then a first-class target for `lla_test` and `lla_recover`.
- `lla recover` / `lla_recover`: counterfactual dead-code elimination on admitted
  artifacts. Candidates are top-level and nested statements/declarations (export
  assignments and export-named declarations protected); deletions must leave every
  differential-grid output byte-identical; acceptance is greedy-cumulative across rounds
  with a re-recovery pass over the produced slice; the final slice is re-verified
  against the full registered plan. Originals untouched; slices under `out/recovery/`.
- Chain proven in the suite (A15): six sealed fixtures (development + holdout; asar +
  AES-256-GCM, zip + AES-256-CBC, raw marker + XOR) unseal with digest confirmation,
  pass the registered oracle on the decrypted plaintext, and recover to a smaller
  module.exports-preserving slice — original container bytes unchanged.
- Measured on the 12 owner-authorized Stage-1 artifacts: see reports/recovery.md.
- `docs/rea-integration.md`: combined LLA + `rea-agents@7.0.0` MCP configuration,
  unseal → test → recover → analyze → re-verify workflow, and measured limits (Stage-1
  and sealed-container paths only; grid-bounded equivalence).
- Lab scope root widened to the repository so `out/` derived artifacts stay admissible;
  scope file now lists `unseal` and `recover`.
- DECISIONS D017 (recovery method), D018 (REA as downstream consumer) and D019 (static
  unseal, derived registration, digest confirmation).
