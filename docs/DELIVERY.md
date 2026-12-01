# Delivery and acceptance review

## Expected repository tree (target, not shipped code)
```text
bla-counter/
  START_HERE.md  AGENTS.md  PRD.md  TASK.md  SKILL.md
  README.md  SECURITY.md  LICENSE  CHANGELOG.md
  PROJECT_STATUS.md  DECISIONS.md
  package.json  package-lock.json  tsconfig.json
  src/{core,adapters,verification,sandbox,benchmark,mcp,cli}/
  schemas/  fixtures/{generators,manifests,upstream.lock.json}
  tests/{unit,integration,adversarial,fixtures}/
  skills/bla-counter/{SKILL.md,references/}
  docs/  references/  reports/  .github/workflows/
```
Keep specifications separate from implementation artifacts. The root handoff documents are canonical; generate portable skill references from them at packaging time. A consistency test compares content hashes of generated copies. Runtime Skill references must remain usable without the development repo. Include actual verified MCP client setup and no automatic config changes.

## Required report artifacts
- PROJECT_STATUS.md: work-package status, blockers, next steps, actual commands and evidence links.
- DECISIONS.md: ordinary decisions and deviations, rationale, consequences and test impact.
- docs/upstream-review.md: pinned upstream revisions, read files, license and verified/unverified findings.
- docs/threat-model.md: assets, trust boundaries, adverse inputs, constraints, residual risks.
- reports/capabilities.json: per-format operation support, test status and limitations; no unsupported format marked implemented.
- reports/benchmark.md and raw JSONL attempts: corpus, arms, sample counts, preflight, metrics, missing data, failures and reproduction steps.
- reports/test-summary.md: environment, command outputs/paths, pass/fail/skip counts, requirement/test traceability.
- README: what BLC is and is not, requirements, local install, verified CLI/MCP examples, Skill installation, safe fixture walkthrough, reproduction, limitations.

## Release checklist
Confirm clean installation and build; core safety gates; no modifications to target originals; actual CLI/MCP integration; reviewed portable skill; benchmark labels correct; upstream sources pinned or clearly unavailable; release claims supported by reports; no credentials or unnecessary artifact copies in package. Report platform limitations. No automatic push/publish/deploy. Use MIT for original code if selected after review and preserve required upstream notices for any reused material. Do not claim upstream endorsement.

## Final handoff format
1. Status: complete offline MVP / partial / blocked; separately list upstream and live validation status.
2. Repository location, root, build/run commands and verified client configuration.
3. Capability matrix: format, operation, test evidence, limitations.
4. Test summary: actual counts and links; failed and skipped tests included.
5. Benchmark: actual measured values or not run, sample size and denominators, no fabricated results.
6. Remaining issues, decisions and next work package.
