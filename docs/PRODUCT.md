# Product brief — Who BLC is for and why it exists

## Problem statement
AI software analysis workflows frequently consume source, parser output, metadata and tool diagnostics directly into model context. Adversarially structured artifacts can increase parsing cost, inject misleading assertions or cause an agent to mistake declarations for verified behavior. BLA explicitly targets this workflow. The user needs an independent tool that makes such analysis more reliable and economical on targets they own or are authorized to test. BLC counters the *analysis failure modes*, not access controls. It does not alter protected artifacts or provide guaranteed source reconstruction.

## Personas and jobs to be done
| Persona | Situation | Desired outcome | Not their job |
|---|---|---|---|
| Software owner / release engineer | Evaluates their own BLA-protected release | Compare clean/protected behavior, understand analysis reliability and overhead | Disable license enforcement or modify production artifacts |
| Authorized security researcher | Evaluates adversarial software-analysis defenses in a lab | Reproducible, provenance-rich results with uncertainty and bounded resource use | Analyze unknown third-party assets outside authorization |
| AI-agent/tool developer | Integrates code analysis into Codex, Claude Code or another compatible client | Small typed MCP responses, consistent tool contracts and reliable fallback Skill | Depend on a single model or fabricate coverage |
| CI maintainer | Runs repeated regression on synthetic fixtures | Offline, deterministic checks and machine-readable failures | Require API keys for routine tests |

Primary user: AI-agent developers and researchers testing authorized artifacts. Secondary: release engineers and CI maintainers. Initial environment: local terminal, Node runtime, local stdio MCP client. No SaaS backend, account system, web UI or cloud service in MVP.

## User stories
- U01: As an owner, I can register a local fixture and get its hash, format, scope and budget without changing its bytes (R01/R03).
- U02: As a researcher, I can ask whether BLA indicators were observed and see evidence with uncertainty, rather than a binary verdict from a string match (R03/R05).
- U03: As an agent developer, I can inspect a bounded page of evidence without feeding an entire artifact or embedded instructions into context (R02/R04/R09).
- U04: As a researcher, I can evaluate a specific claim against an independent oracle and see conflicts rather than fabricated certainty (R05/R06/R07).
- U05: As an owner, I can compare clean/protected synthetic fixture behavior under a registered test plan (R07/R08).
- U06: As a CI maintainer, I can run repeatable offline regressions, inspect failures, and export JSON results (R10/R12).
- U07: As an agent developer, I can install a portable Skill, discover the MCP tools/resources, and operate without MCP when unavailable, with reduced capabilities clearly stated (R11).
- U08: As a researcher, I can compare agent task completion, false verified claims and actual usage on matched experimental arms, without mistaking estimates for measurements (R10).

## Journey A — owner checks a release fixture
1. Owner registers approved local path and operation list through a host-controlled manifest. BLC reads and validates scope; the model cannot grant itself access.
2. Owner invokes CLI detect or agent invokes open/detect. BLC returns artifact hash, format, classification and evidence IDs.
3. User asks one focused question (e.g. whether the fixture's observable output matches its declared behavior). Planner proposes only allowed operations; inspector returns bounded pages.
4. A registered fixture test runs only in a disposable sandbox with an independent oracle, if available. Otherwise report remains partial.
5. Report contains what is observed, verified, contradicted and unknown, plus limits and unchanged-hash check. The owner decides what to do with the result.

## Journey B — AI agent encounters suspicious data
Agent loads Skill, checks tool availability via doctor, opens approved target, then follows open -> detect -> plan -> inspect -> evidence -> report. It uses test only for a registered approved fixture. A tool returning a warning, contradictory assertion or budget limit does not authorize retries without bounds, scope expansion, or execution. Agent reports gaps and stops at limits.

## Journey C — benchmark maintainer
Maintainer freezes corpus and oracle, records clean/protected equivalence preflight, runs randomized matched baseline and BLC arms. CI runs offline checks, a separately configured lab can run real model experiments. Results include failures, abstentions and costs. Release claims are based on actual evidence, not project branding.

## Success and positioning
BLC is useful if it reduces false verified claims and/or resource waste while maintaining coverage and scope safety. See PRD for proposed quantitative release objectives. It is not a BLA fork, a decoder, a universal deobfuscator, a debugger evasion toolkit, or a mechanism to obtain secrets. Do not market it as guaranteed anti-BLA. Name and MIT license for original code are proposed choices; upstream trademark/license attribution remains separate. Product and technical docs are in English for portability across coding agents.

## Release slices
- MVP: JS/TS, offline evidence pipeline, local CLI, nine MCP contracts with explicit unsupported outcomes, portable Skill, deterministic regressions.
- v0.2 candidate: validated Python/WASM/ASAR/SQLite inventory as individually tested adapters, additional fixture families.
- Research track: optional metadata adapters and real agent benchmark. No release-date promise. Native and DEX support remain format detection only until separately designed and tested.
