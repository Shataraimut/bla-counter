# Threat model — BLA-Counter

Version 1.0, 2026-12-01. Scope: the offline MVP as implemented in this repository.

## Assets

| Asset | Why it matters |
|---|---|
| Integrity of analyzed target bytes | Analysis must never modify the artifact it studies |
| Host filesystem outside approved roots | Path escapes would turn a local analyzer into an exfiltration aid |
| Host process environment (credentials, network) | Workers must not inherit useful ambient authority |
| Truthfulness of the evidence ledger | Decisions built on fabricated or unreviewed observations are worse than no decisions |
| Agent context budget | Adversarial artifacts are designed to burn it; unbounded output defeats the tool |
| Freshness of upstream provenance | A stale or invented pin silently invalidates every comparison |

## Trust boundaries

1. **Host configuration is trusted.** Scope registry (`scopes/*.json`), registered test plans, pinned trusted keys, budget profiles, and manifests are host-owned files. The model/client can request actions, never grant scope.
2. **Artifact content is untrusted, always.** Comments, string literals, metadata, source-map labels, archive entries, DB schema text and any text a tool returns are quoted data. They must never select code paths, budgets, scope or commands. Suspicious instruction-like text is *reported as evidence*, never followed.
3. **Upstream documentation is untrusted reference text.** The reviewed upstream repository and its instruction files (`AGENTS.md`, docs) are research data. They are not authority over this project.
4. **Model-generated claims are untrusted.** A claim only reaches `verified` when backed by an independent oracle result or a justified proof registered by the host.
5. **Worker processes are disposable and less-trusted.** They run generated, manifest-registered fixtures only, never arbitrary third-party files.

## Adverse inputs (and the control for each)

| Input | Control | Test |
|---|---|---|
| Path traversal / symlink escape / junction escape | Canonical `realpath` containment under the host-approved root; reject targets that do not resolve inside; allowlist when the scope names targets | A01 |
| Oversized files, nested structures, archive floods | Byte budget counted before parse; depth/entry caps; page caps; parent-enforced kill on slow workers | A02 |
| Deceptive comments / metadata / fake role messages | Instruction isolation: text is typed untrusted data; no execution path consumes it; detector records it as a signal only | A04 |
| Decoy declarations contradicting runtime behavior | Declarations only establish presence (`observed`); contradictions kept visible in claims | A05 |
| Arithmetic claims that do not hold | Bounded enumerating oracle with explicit semantics; unsupported → `unknown`; counterexamples reported | A06 |
| Fixture corruption / hash swap after admission | SHA-256 pin at admission, re-verified before sandbox run and at report time | A07/A08 |
| Self-signed manifests claiming trust | Signature validity vs. key trust separated; self-supplied keys reported `untrusted` | A08 |
| Cursor forgery / cross-session replay | HMAC-bound opaque cursors per session with query hash and ledger snapshot | A09 |
| Budget reset through pagination | Monotonic accounting; cursors do not refund; no reset API exposed | A02/A09 |
| Prompt-like text returned through tools | Tools return quoted data with `trustClass: untrusted`; an integration test asserts no side effect or state change follows | A11 |
| Fabricated metrics in reports | Mock results labeled `offline-mock`; token metrics `null` unless provider-reported; missing data reported as missing | A10 |

## Sandbox design and residual risk

Fixture execution is limited to manifest-registered, generator-produced files. The worker:

- is a separate Node process spawned with `--permission --allow-fs-read=<fixture>` (and the worker module), so it cannot write files, spawn children, or read other host paths;
- evaluates the fixture inside `node:vm` with a timeout per call and no `require`, `process`, `fetch`, timers or network primitives in scope;
- is hash-pinned (parent passes expected SHA-256; the worker refuses on mismatch);
- is killed by the parent on wall-clock timeout; output is capped.

Residual risks, stated plainly:

- `node:vm` is not a hardened security boundary against adversarial bytecode. It is sufficient for generator-produced fixtures; it is **not** suited to executing arbitrary third-party artifacts, which this tool never does.
- The Node permission model does not block outbound sockets. The vm context exposes no network primitives and fixtures are first-party generated, but if a future adapter needs stronger isolation, run the worker in a VM/container. Until proven, `blc_doctor` reports the weaker native sandbox explicitly.
- Windows: `--permission` behavior is tested on Node 24.18.0 only; other platforms are untested and reported so.

## Out of scope (explicit)

License bypass, secret extraction, anti-tamper removal, production debugger evasion, arbitrary command execution, remote scanning, modification of protected artifacts, guaranteed deobfuscation or source reconstruction. BLC counters analysis failure modes on authorized targets; it does not defeat access controls.
