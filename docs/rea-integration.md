# BLC + REA — combined reversing stack for BLA-protected JavaScript

BLC-Counter answers *what is protected and what does it actually do*. REA answers *what
is this program semantically*. Chained in that order, a woven BLA artifact becomes a
small, behavior-verified slice that a general-purpose agent can read; run REA on the raw
artifact and the decoy corpus exhausts the context window, run it on the recovered slice
and the payload is the only code left.

## Components (verified 2026-12-01)

| Component | Pin | Notes |
|---|---|---|
| `rea-agents` | npm `rea-agents@7.0.0`, integrity `sha512-aIQx6EVG94lYF0B6CR9LZY0Su+rfhekljIgEdCrAvB/YwIeL9heJYgDDXvKn/2XIbuggNLAs512JmWmAodGMng==` | MIT; GitHub `morluto/rea` main `82613c0aceb755e2f69f346f0e8e947514689542`; MCP server + CLI; static JavaScript application analysis runs without the native engine |
| BLC | this repository, `dist/mcp/server.js` | eleven typed tools (incl. `blc_unseal`, `blc_recover`); sandboxed differential evaluation |

REA install:

```bash
npx rea-agents setup
```

REA CLI, static path that needs no native engine:

```bash
npx -y rea-agents@latest analyze-javascript-application <path> --json
```

## Combined MCP configuration

Both servers speak MCP over stdio. One client session, two servers:

```json
{
  "mcpServers": {
    "blc": {
      "command": "node",
      "args": ["D:/mmmm/bla-counter/dist/mcp/server.js"],
      "env": { "BLC_SCOPE_DIR": "D:/mmmm/bla-counter/fixtures/scopes" }
    },
    "rea": {
      "command": "npx",
      "args": ["-y", "rea-agents@7.0.0", "mcp"]
    }
  }
}
```

`npx` resolves the pinned version; the setup step (`npx rea-agents setup`) writes REA's own
local config once. BLC needs no network and no setup beyond `npm run build`.

## Workflow

1. **Admit and classify — `blc_open` → `blc_detect`.**
   Scope-checked admission pins the SHA-256. Detection reports `confirmed` for registered
   artifacts (trusted manifest) and structural signals otherwise. Blind structural
   detection does not fire on real BLA stage-1 output (measured: 0/12), so provenance and
   behavior are the operative checks, not regexes.

2. **Unseal executable containers — `blc_unseal`.**
   When the artifact is an EXE-prefixed ASAR, a ZIP, or a `#BLC-SEALED#` raw blob whose
   payload is ciphertext, unseal extracts the container structurally, harvests decrypt
   keys and declared sha256 digests from the loader text embedded in the artifact itself,
   and accepts a plaintext only on a declared-digest match or JS-structural validation.
   When the loader derives its key at runtime, the loader text is evaluated inside the
   permission-sandbox with a stubbed fs and capture at the `createDecipheriv` boundary —
   the sealed binary is still never executed as a whole or patched, so embedded
   integrity checks remain intact on disk. The recovered source is registered as a
   derived fixture (`out/unsealed/<id>/`, `container-map` evidence) and becomes a
   first-class target for the steps below. Steps 2 and 3 are alternatives, not a forced
   pair: already-plaintext artifacts skip 2.

3. **Prove the oracle — `blc_test`.**
   Registered plan assertions execute inside the permission sandbox against the
   *original* bytes (or the digest-confirmed unsealed plaintext). This is the ground
   truth the recovery step is measured against.

4. **Counterfactual recovery — `blc_recover`.**
   The recovery worker repeatedly proposes statement deletions, evaluates the candidate
   source over a differential grid (plan assertions plus numeric/empty-string probes),
   keeps only deletions that leave every grid output identical, and re-verifies the final
   slice against the full registered plan. Decoy corpus, gate calls and woven dead bodies
   are eliminated because removing them changes nothing; live payload code fails the
   differential test and survives. Output: a single slice file plus ledger evidence
   (`recovery-slice`) with byte counts, rounds, deletions and verification totals.

5. **Semantic reconstruction — REA on the slice.**
   Point `analyze-javascript-application` at the recovered file, not the original. The
   slice is behavior-verified and typically far smaller, so the agent's context carries
   the payload rather than the decoy corpus. REA returns structure, call graph and
   application-level summary for the payload.

6. **Re-verify — `blc_test` on the slice.**
   Feed the recovered file back through the fixture harness under a fresh registered entry
   (or the same plan through the CLI) to confirm the reconstruction target still passes
   the oracle. Any semantic claim assembled by REA is checked against this, never against
   the decoy corpus.

Full sealed chain, one line per step: `blc_open <exe>` → `blc_unseal` (derived session)
→ `blc_test` on the derived target → `blc_recover` on the derived target → REA on the
slice → `blc_test` re-verification. The sealed EXE is read once at admission and never
touched again.

## Measured recovery results (this repository)

`reports/recovery.md` holds the full table over the twelve real stage-1 artifacts
(2026-12-01). Headline numbers:

- 12/12 artifacts recovered; total 1,655,599 → 263,720 bytes (15.9%), per-artifact ratios
  6.0%–30.7%;
- 15,516 accepted deletions over 6–8 rounds per artifact, 255.7 s total wall time;
- 84/84 registered plan assertions still match on the produced slices — zero failed, zero
  timed out;
- each slice keeps the `module.exports` binding, so the fixture harness and REA both load
  it unchanged.

The balanced variants shrink to ~9% (payload plus residual woven helpers); the bankrupt
variants keep a larger payload-bearing core (~6% for strings, ~21% for arith, ~31% for
state), which is itself a measured property of how bla-agents weaves each family.

## Measured sealed-container results (this repository)

four container/cipher combinations (literal-key and runtime-key variants), each
generated in a development and a holdout split (`npm run fixtures:generate`), measured
by test A15:

| container | cipher / key form | outcome |
|---|---|---|
| EXE-prefixed ASAR (`dev/hold-arith-sealed.bin`) | AES-256-GCM; key as hex literal in loader | digest-confirmed decrypt, oracle 10/10 on plaintext, slice smaller, container sha256 unchanged |
| EXE-prefixed ASAR (`dev/hold-arith-runtime-sealed.bin`) | AES-256-GCM; key derived at runtime (`createHash("sha256")` over an embedded seed) | literal-harvest fails by construction; sandboxed loader-eval captures the derived key and plaintext, digest-confirmed, same chain |
| ZIP with prepended bytes (`dev/hold-strings-sealed.bin`) | AES-256-CBC; key via `Buffer.from("<base64>","base64")` | same chain, entries extracted from central directory |
| raw `#BLC-SEALED#` blob (`dev/hold-state-sealed.bin`) | repeating XOR, 16-byte key; key/digest in header comments | same chain, structural validation plus digest confirmation |

A tampered ciphertext copy is refused (`UNSUPPORTED_FORMAT`); nothing is guessed.

## Honest limits

- **Unseal needs the loader to be readable.** Keys and declared digests are harvested
  from loader text inside the artifact (hex/base64 literals, `Buffer.from`, ASCII/UTF-16
  strings; 32 candidates max), and runtime-derived keys are captured by evaluating that
  loader inside the permission sandbox at the `createDecipheriv` boundary. There is no
  brute force and no external key source; a loader whose key derivation runs outside
  evaluable JavaScript (native addon, separate process, bytes deobfuscated at runtime)
  is out of reach. ZIP64 archives are unsupported. Container/cipher coverage is the
  generated combinations above — claimed no further.
- **Stage-1 only.** The recovery method was demonstrated against bla-agents 3.7.0 stage-1
  output (woven decoy corpus, gate calls, decoy modules). Stage-2 features — self-seal,
  sidecar entanglement, runtime variance — add dynamic checks that a static slice does not
  address. Do not claim coverage beyond what the reports show.
- **Differential equivalence, not proof.** A deletion is accepted when grid outputs are
  identical; the grid is plan assertions plus bounded probes. Behavior outside the grid is
  not certified. The final plan re-verification is the contract.
- **REA was not executed in this repository's verification runs.** REA facts above are
  registry/repository pins, not runtime claims. The REA step requires an agent harness
  with its MCP server connected.
- **BLA blind detection remains a miss** (0/12 on real artifacts, frozen thresholds,
  decision D016). Recovery does not change the detection classifier.
- License bypass, secret extraction and protection removal for third-party software stay
  out of scope for both tools; this stack operates on owner-authorized artifacts only.
