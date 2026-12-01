# Benchmark report — offline-mock

Run date: 2026-12-01 · mode: **offline-mock** (no paid inference) · tokens: `null` (not
measured; provider-backed runs require explicit spend approval and were not performed).

Two corpora are reported separately. Arms are identical for both: **BLC** =
`computeDetection` with `trustedManifest: false` (blind, no provenance shortcut;
positive = `suspected`/`confirmed`, `unknown` counts as abstain) and **naive** =
`/String\.fromCharCode|atob\(|eval\(/`.

## Corpus A — synthetic (`fixtures/manifests/lab.json`)

- Evaluated: **20** JavaScript fixtures (both splits; seeds 1337/9001).
- Excluded: non-JavaScript 8 · expected-class `unknown` 12 · integrity mismatch 0.

| arm | tp | fp | tn | fn | abstained |
|---|---|---|---|---|---|
| BLC | 8 | 0 | 12 | 0 | 0 |
| naive | 8 | 0 | 12 | 0 | 0 |

On this corpus both arms separate perfectly; the naive regex matches the protected
generator's `String.fromCharCode` decoder by construction. Plumbing evidence, not efficacy.

## Corpus B — real upstream BLA (`fixtures/manifests/bla-real.json`)

Owner-authorized Stage-1 `protect` runs of `bla-agents@3.7.0` (commit `7eb258f3…`,
12 artifacts = arith/strings/state × seeds `bla-blc-verify-1/2` × balanced/bankrupt;
provenance in `fixtures/upstream/bla-3.7.0/PROVENANCE.json`). No LLM directives, no
weave/self-seal/sidecar-entangle.

- Evaluated: **12** · excluded 0/0/0 · all labeled `protected-bla-real`, expected `confirmed`.

| arm | tp | fp | tn | fn | abstained |
|---|---|---|---|---|---|
| BLC (blind) | 0 | 0 | 0 | 12 | 0 |
| naive | 12 | 0 | 0 | 0 | 0 |

Every BLC attempt classified `no_indicators_observed`: real Stage-1 output is a woven
decoy corpus (UUID-tagged guard records, named functions, no `_0x` identifiers, no numeric
tables, no modular predicates) and exhibits none of the frozen synthetic families
(D009). The naive regex wins here because `fromCharCode`/`eval(` text survives shielding.

Reading, stated plainly: BLC's blind heuristics do **not** generalize to real Stage-1 BLA
output; on this corpus the naive baseline beats it. Thresholds were not retuned after
seeing these labels (D016). The provenance arm is what confirms real artifacts:
`blc detect` on each of the 12 returns `confirmed` / `trusted-manifest`, and the sandbox
oracle passes 84/84 registered assertions across the corpus (reports/test-summary.md A13).

## Reproduce
```sh
npm run benchmark:quick                                          # corpus A
node dist/cli/main.js benchmark --manifest fixtures/manifests/bla-real.json --jsonl reports/run-bla-real.jsonl
```

Machine-readable records: one JSON object per attempt plus one summary record per run;
every record carries `mode: "offline-mock"` and `tokensMeasured: null`.
