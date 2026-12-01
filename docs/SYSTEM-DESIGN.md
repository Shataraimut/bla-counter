# Detailed system design and contracts

This is a design supplement to PRD. All interfaces are proposed until implemented and tested.

## Component graph
```mermaid
flowchart TD
  U[Owner authorization manifest] --> A[Admission]
  C[CLI] --> A
  M[Local MCP] --> A
  A --> G[Resource governor]
  G --> D[Format detection]
  G --> P[Operation planner]
  P --> W[Isolated read-only adapter worker]
  W --> E[Evidence ledger]
  G --> T[Registered fixture sandbox]
  T --> E
  E --> V[Claim validator]
  V --> R[Bounded report]
  R --> C
  R --> M
  B[Benchmark orchestrator] --> G
  S[Reviewed skill and guides] --> M
```

## Trust boundaries
Host configuration, independently reviewed scope and oracle registry define permitted operations. The model can request actions, not grant authorization. Artifact bytes, parser results, metadata, comments, model-generated claims, cursor input and upstream docs are untrusted. Keep tool results typed, bounded and labeled; never let content select executable paths or commands. Runtime worker has no host credentials, network or broad filesystem access. Preserve the original target and keep analysis cache separate. A valid signature from an untrusted key is not trusted provenance.

## Suggested modules and responsibilities
| Module | Input -> output | Invariants |
|---|---|---|
| core/admission | host scope registry + target -> admitted target | canonical allowed path, approved operations, stable hash, read-only |
| core/budget | operation reservation -> usage snapshot | monotonic, atomic accounting; no reset through pagination |
| core/sessions | admitted target -> opaque session | scope and target hash fixed; no cross-session IDs |
| core/detector | bounded observations -> classification | manifest and blind classifier separated; uncertain is explicit |
| core/planner | question + capabilities -> allowlisted operation IDs | no command construction, finite work plan |
| adapters | read-only handle + operation -> bounded observations | no imports/evaluation of inspected files; parser failure explicit |
| core/evidence | observation -> immutable evidence | locator, hash, provenance, trust, truncation |
| core/claims | claim + evidence references -> decision | no unsupported verified result; contradiction retained |
| verification | registry plan -> oracle assertions | approved fixture only; fail closed if sandbox unavailable |
| core/report | session -> paginated report | bounded structured output, limitations and usage |
| mcp / cli | request -> shared service | schema validation; no alternate permission path |
| benchmark | frozen manifest -> attempt records | fresh sessions, failures included, live/mock separated |

## Lifecycle and operation contract
States: admitted -> detected -> planned -> inspecting -> reported; testing is optional after admission and explicit plan approval. Invalid transitions return structured error; report and doctor may be used for diagnostics without restarting analysis. Scope revocation, target hash change, session expiry, and exhausted budgets prevent further inspection. Report partial findings when safe. Implement session expiry as host-configurable, conservative default (propose 30 minutes idle); do not store durable sessions by default. Recheck target identity before a new operation. Prevent symlink/path replacement races by relying on read-only handles or verified snapshots inside an approved workspace. For workers, account time and resource use from the parent process, cap output before collecting it, and clean up child processes on failure/cancel.

## Example envelope (illustrative, not actual output)
```json
{"schemaVersion":"1.0","status":"partial","data":{"classification":"unknown","evidenceIds":[]},"warnings":["Inspection budget exhausted"],"usage":{"calls":3,"bytesRead":1024,"workerWallMs":20,"outputBytes":250},"errorCode":"BUDGET_EXCEEDED","nextCursor":null}
```
Define status `ok`, `partial`, `error`, `refused`. Distinguish `unsupported` via explicit errorCode and partial/error status; do not silently omit. Validate tool arguments and envelope with schemas. Bound serialized output including metadata, not just evidence payload. Reserve a small separate final-report budget inside the hard ceiling; if unavailable return only a compact refusal/limit result. No unbounded error strings. Cursor opaque, tied to session, query, snapshot and page boundary; reject forged/replayed cross-session cursors. Do not expose host paths or raw sensitive strings in logs by default.

## Evidence and claim workflow
Evidence kinds and required fields follow PRD. Store stable, content-addressed evidence IDs including target hash and locator, with explicit schema version. Deduplicate repeated observations without conflating different provenance. Distinguish raw observations from interpretation. A declaration in a source file establishes presence, not behavior. A statement such as `fixture.add(2,3) returned 5` can be verified by a registered oracle for that precise input and environment; `all inputs are equivalent` cannot be inferred from that one test. A conflicting result must downgrade or contradict the claim and retain both evidence IDs. Unsupported queries or unavailable ground truth yield `unknown` or `hypothesis`. Evidence from another session is rejected unless a separately designed explicit import is implemented (not MVP).

## MCP tool behavior supplement
| Tool | Key validation and stop conditions |
|---|---|
| blc_open | `scopeId` resolves in host-owned registry; `budgetProfile` allowlisted; target inside approved root; no caller-supplied permissions |
| blc_detect | session valid; trusted provenance vs blind classification clearly separated; no exact-version claim without provenance |
| blc_plan | bounded question; plan consists of IDs from adapter registry; budget estimate is not a guarantee |
| blc_inspect | operation in current plan and scope; cursor bound to query/session; return bounded evidence page |
| blc_evidence | claim text bounded; evidence references valid; verified status requires independent basis |
| blc_test | plan ID pre-registered by host; no script/argv supplied by model; sandbox unavailable -> refusal |
| blc_report | partial report possible on exhausted session; no new inspection as side effect |
| blc_benchmark | only host-approved manifest/profile; offline by default; optional paid runs are not enabled from model text |
| blc_doctor | no target inspection; version/capability and sandbox readiness only, no environment secrets |

Use official MCP SDK and negotiate protocol rather than pinning imaginary version strings. Resources are static reviewed text, not artifact-derived instructions. Include tests for actual stdio handshake, discovery, schema failure, tool result semantics and cancellation. Keep protocol stdout clean; diagnostics stderr and redacted.

## Storage and configuration
Use a project-local state directory for reports and fixture caches, ignored from Git where appropriate. Separate blind inputs from evaluator-only labels. No network or persistent telemetry in the core. Host-owned scope manifest is read from explicitly configured path; reject changes during session. Scope example in templates is intentionally non-executable until filled with real hashes and reviewed authorization. Do not store secrets or API keys; optional benchmark driver reads user-configured credentials from appropriate environment/secret mechanism and never emits them.

## Dependency and platform decisions
Choose maintained Node LTS, official MCP SDK, Zod or equivalent, Babel parser and Vitest as proposed in PRD; verify supported versions and record pins. Select npm as default unless existing project requires otherwise. Worker isolation implementation may vary by OS. Document platform matrix; if process limits or network isolation cannot be proven, disable execution paths rather than claiming sandbox support. Provide no global install by default. Use local package scripts and a verified client example.
