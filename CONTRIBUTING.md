# Contributing to BLA-Counter

Thanks for wanting to build this out. This project has opinions — read this file before
your first PR. None of it is bureaucracy; each rule exists because a real failure mode is
behind it.

## What this project is

An evidence-first analysis stack for *owner-authorized* artifacts protected by LLM-agent
hardening pipelines. Everything it claims is measured: claims are `verified` only through
an independent oracle, benchmarks report failures as loudly as successes, and limits are
documented instead of hidden.

## Hard scope rules (PRs violating these are closed without discussion)

- Targets are **owner-authorized artifacts only**: locally generated synthetic fixtures,
  public challenges with explicit permission, or the owner's own protected binaries.
- **Never modify originals.** Every operation is read-only; sha256 is re-verified before
  and after. A PR that patches a target binary is out of scope, full stop.
- **No host execution of unknown artifacts.** Execution happens only through the
  `node --permission` sandbox workers under `sandbox/`, with hash pins and vm timeouts.
- No features whose primary purpose is third-party license bypass, secret extraction, or
  protection stripping on software you don't own.

## Dev setup

```sh
git clone https://github.com/Shataraimut/bla-counter.git
cd bla-counter
npm ci
npm run build
npm run fixtures:generate   # writes fixtures/generated/ (gitignored) + verifies manifest
```

Requires Node >= 24 (uses `node:sqlite` and the permission model) and npm with the
committed `package-lock.json` (exact pins, no floating ranges).

## Gates — must be green before a PR

```sh
npm run build
npm run lint
npm run typecheck
npm test                    # unit + adversarial
npm run test:integration    # CLI / MCP / sandbox / adapters / benchmark
npm run fixtures:generate
git diff --exit-code fixtures/manifests/lab.json   # fixtures must be deterministic
npm run benchmark:quick
npm run build:skill
git diff --exit-code skills/                        # packaged skill must be reproducible
```

CI runs all of this on `ubuntu-latest` and `windows-latest` with Node 24. A red matrix
leg is a red PR.

## Conventions

**Evidence first.** A claim is `verified` only when an independent oracle matches. A
declaration in the code alone never establishes behavior. If you add a check, wire it to
an evidence kind — see `src/core/` and `reports/capabilities.json`.

**DECISIONS entries.** Any design change with alternatives gets an entry in
`DECISIONS.md` (`D0xx`, same format as existing ones: context, options, decision,
consequences). Renumbering is never done; supersede, don't edit history.

**Fixtures are deterministic and generated.** Never hand-edit `fixtures/generated/` or
`fixtures/manifests/lab.json` — edit `src/fixtures/generate.ts` and regenerate. Seeds are
pinned (1337 development / 9001 holdout). `fixtures/manifests/lab.json` must stay
byte-identical across regeneration; CI enforces it.

**The MCP tool list is a public contract.** `EXPECTED_TOOLS` in
`tests/integration/mcp.test.ts` freezes the exact tool set. Adding or removing a tool
means updating that list, the README, and the skill in the same PR.

**Version bumps.** `TOOL_VERSION` in `src/core/schemas.ts` and `package.json` move
together. The CHANGELOG gets an entry with the same date.

**Skill packaging.** `npm run build:skill` regenerates `skills/bla-counter/` from the
root `SKILL.md` + root `references/`. Edit the root copies; packaged ones are build
output.

**Sandbox code.** Workers under `sandbox/` run with `node --permission` and explicit
fs-read grants only. They must not gain network access, child-process access, or write
grants. Capture boundaries (e.g. the `createDecipheriv` wrapper) exist so data can be
observed without loosening the sandbox — keep it that way.

## Common contribution recipes

**New format adapter** — `src/adapters/`, then register the capability in
`src/adapters/registry.ts` (`FORMAT_CAPABILITIES`) with honest `limitations`, add a
fixture in `src/fixtures/generate.ts`, a unit test, and an integration leg.

**New test obligation / oracle path** — `src/core/` plus a plan entry in the lab
manifest schema. Plans are registered, not ad-hoc: `blc test` only runs registered
plans against hash-pinned fixtures.

**New sealed-container shape** — `src/unseal/` (`unseal.ts` structural extraction,
`decrypt.ts` cipher attempts, `loader-eval.ts` + `sandbox/unseal-loader-worker.mjs` for
runtime-derived keys). Every new cipher or container must be proven by a generated
fixture where the static path fails by construction.

**New recovery heuristic** — `sandbox/recover-worker.mjs` + `src/core/service.ts`.
Counterfactual acceptance stays: a deletion is kept only when every grid output is
byte-identical, and the final slice is re-verified against the full plan.

## PR process

- One logical change per PR. Small PRs get reviewed fast.
- Tests come with the change, not after it.
- Describe the *why* in the PR body; link the DECISIONS ID if you added one.
- Never include real credentials, tokens, or secrets — CI greps for common patterns, and
  a leaked token in git history is a permanent problem.
- Your first PR: look for `good first issue`, or pick a `limitations` line from
  `reports/capabilities.json` and fix it for real.

## Security

Report vulnerabilities privately — see [SECURITY.md](SECURITY.md). Do not open public
issues for exploitable behavior.

## Code of conduct

Participation is covered by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
