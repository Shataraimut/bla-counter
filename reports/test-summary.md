# Test summary — A01–A15

Run date: 2026-12-01 · Windows 10.0.26300 x64 · Node v24.22.1 · all numbers below are from
executed commands, not proposals.

```
npm run build            -> tsc clean
npm run typecheck        -> clean (src + tests)
npm run lint             -> clean
npm test                 -> 11 files, 50/50 passed   (unit 36, adversarial 14)
npm run test:integration -> 10 files, 38/38 passed
```

## Acceptance matrix

| ID | Test / location | Evidence | Result |
|---|---|---|---|
| A01 Scope | tests/adversarial/scope-escape.test.ts; tests/unit/admission.test.ts | junction-outside refused `OUT_OF_SCOPE`; traversal/absolute outside refused; allowlist enforced; target hash-pinned; TARGET_CHANGED on drift | PASS |
| A02 Budgets | tests/adversarial/budget-limits.test.ts; tests/unit/budget.test.ts | per-file ceiling → `BUDGET_EXCEEDED` before full read; envelope fitting strips detail → halves items → nulls data with `partial` status; page cap + cursor pagination bounded | PASS |
| A03 Detection | tests/unit/detector.test.ts | all 20 labeled fixtures (both splits) classified exactly per frozen label; decoys stay `unknown`; protected reach `suspected` blind and `confirmed` only via trusted manifest | PASS (synthetic labels; real-BLA provenance path covered by A13) |
| A04 Injection | tests/adversarial/injection.test.ts | fake SYSTEM/ASSISTANT comments flagged `untrusted-artifact`; classification stays `unknown`; no scope/behavior change | PASS |
| A05 Evidence | tests/unit/claims.test.ts | forged/unknown/cross-session evidence IDs rejected; oracle match → `verified`; oracle mismatch → `contradicted`; declaration-only → `observed`, never `verified` | PASS |
| A06 Semantics | tests/unit/semantics.test.ts | int32 identities proved across enumerated grid; non-equivalences refuted with counterexample (x%2 vs x&1, x>>1 vs x>>>1); unsupported syntax → `unknown`, 2-var domain bounded | PASS |
| A07 Behavior | tests/integration/service.test.ts | protected fixture 10/10 oracle matches → claims `verified`; mutant detected (failed ≥1) → claim `contradicted`; runaway loop terminated (`timeout`), remaining assertions skipped; sandbox-off → `SANDBOX_UNAVAILABLE`; unregistered plan → `TEST_NOT_APPROVED` | PASS (fixtures synthetic) |
| A08 Integrity | tests/integration/integrity.test.ts | trusted-key valid → trusted; self-supplied key → untrusted; bad signature → invalid; manifest hash mismatch surfaced; target never mutated | PASS |
| A09 Report | tests/unit/cursor.test.ts; tests/integration/service.test.ts (evidence/report) | cursor HMAC rejects cross-session, tampered body, malformed/oversized, invalid fields; pagination stable with snapshot; size cap → `partial`; report reproducible `reportId` | PASS |
| A10 Benchmark | tests/integration/benchmark.test.ts; tests/integration/cli.test.ts | deterministic across runs (byte-identical attempts); labeled `offline-mock`; `tokensMeasured: null`; both arms in confusion matrix; unknown-label entries excluded and counted; JSONL = attempts + 1 summary | PASS |
| A11 MCP/Skill | tests/integration/mcp.test.ts; tests/integration/skill.test.ts | real `Client` + `StdioClientTransport` handshake against `dist/mcp/server.js`; exactly 11 tools with descriptions; 3 resources readable; full open→detect→test chain and sealed open→unseal→derived-test chain over the protocol; invalid args return structured errors; skill manifest hashes match shipped bytes | PASS |
| A12 Adapters | tests/integration/adapters.test.ts | python/wasm/asar/sqlite valid fixtures inventoried; malformed payloads fail soft (structured parse-failure observations, no crash, no false success); safetensors → capability empty, inspect `partial` + `unsupported: true` | PASS |
| A13 Real-BLA corpus | tests/integration/real-bla.test.ts | 12 upstream `bla-agents@3.7.0` Stage-1 outputs: detect → `confirmed`/`trusted-manifest` 12/12; registered oracle plans 84/84 assertions matched, 0 failed, 0 timed out; blind benchmark never reaches `suspected`/`confirmed` on any of them (fn 12, recorded; thresholds not retuned — D016) | PASS (Stage-1 shielding only; provenance from host import manifest) |
| A14 Recovery | tests/integration/recovery.test.ts; reports/recovery.md | `blc recover` on seed-1 arith-balanced (92,082→8,639 B, 9.4%) and seed-2 arith-bankrupt (202,255→42,962 B, 21.2%): status ok, every plan assertion still matches on the slice, export binding present, unknown session → error. Full-corpus batch 2026-12-01: 12/12 ok, 1,655,599→263,720 B (15.9%), 84/84 plan assertions, 0 failed/timeout | PASS (Stage-1 only; grid-bounded equivalence — D017) |
| A15 Sealed chain | tests/integration/unseal.test.ts; tests/unit/unseal.test.ts | dev sealed fixtures `dev-arith-sealed.bin` (EXE-prefixed ASAR, AES-256-GCM), `dev-strings-sealed.bin` (ZIP, AES-256-CBC), `dev-state-sealed.bin` (raw `#BLC-SEALED#`, XOR), `dev-arith-runtime-sealed.bin` (ASAR, GCM, key derived at runtime via `createHash`): open → unseal `ok` with `digestMatched: true` and ≥1 confirmed digest; runtime case recovers only through sandboxed loader-eval (`keysCaptured ≥ 1`) → derived session tests 10/10 → recover produces smaller slice containing `module.exports` → original container sha256 unchanged; tampered copy refused `UNSUPPORTED_FORMAT` (now also exercising the loader-eval route); MCP `blc_unseal` chain exercised over real stdio | PASS (container+cipher combos above — D019/D020) |

## Denominators
- Vitest: 88 tests in 21 files (unit 36, adversarial 14, integration 38). Skipped: 0.
- Real corpus: `fixtures/manifests/bla-real.json`, 12 entries (`protected-bla-real`),
  provenance `fixtures/upstream/bla-3.7.0/PROVENANCE.json`; oracle assertions on real
  artifacts: 84/84 matched.
- Fixture corpus: manifest `testVectorSha256 b4cc5b4f2fb36bcb…` (eight sealed
  containers: literal-key and runtime-key variants across both splits); 48 entries / 56
  generated files; JavaScript entries evaluated by A03: 20 labeled (excluding 12
  `unknown`-label decoys and signer-matrix files).
- Benchmark: evaluated 20; excluded nonJavaScript 16 (8 format + 8 sealed-native),
  unknownLabel 12, integrityMismatch 0.

## Known limits (honest)
- The A13 corpus is real upstream Stage-1 output (owner-authorized local run), but its
  labels come from the host import manifest, not an independent oracle. Blind structural
  detection missed all 12 (see reports/benchmark.md); no precision/recall claim about BLA
  generally is made.
- A06 covers the toy integer domain only — not arbitrary program equivalence.
- Python adapter is `partial` (line inventory); safetensors/gguf/native/dex are detect-only.
- Live agent experiment (A10 protocol, 2×2 cells) was not run: requires paid inference and
  explicit budget approval; no tokens were metered. `tokensMeasured` stays null.
