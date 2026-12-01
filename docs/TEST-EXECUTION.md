# Testing operations — from fixtures to evidence

Read `references/TESTING.md` first for acceptance definitions and metrics. This document specifies execution order and test data hygiene. Commands are intended targets for implementation, not available tools in this handoff.

## Step 1: Establish test layers
Create deterministic unit tests and temporary isolated test directories. Test scope/limit accounting before parsers. Use local synthetic inputs: arithmetic, formatting, and state transitions, with independently calculated expected outcomes and edge cases. Include a deliberately incorrect implementation to demonstrate the oracle catches mistakes. Create benign decoy metadata, malformed inputs, and repeated content with explicit sizes; no real secrets. Test untrusted data as text, never as executable instruction. Keep all fixture sources human-reviewable and generator seeds logged.

## Step 2: Generate upstream fixtures when available
Review pinned BLA source and license; document its CLI help and supported options. Acquire dependencies in a separate approved build environment; use no production assets. Generate protected copies of the synthetic fixture sources using the documented upstream pipeline; capture the exact command, flags, version and output hash. Check clean/protected oracle behavior before including a pair. Record preflight failures. Store generated artifacts separate from originals; never patch protected samples to obtain a passing test. If upstream setup is unavailable, mark real BLA tests blocked and run synthetic tests, clearly labeled. A synthetic decoy is not proof of detecting BLA.

## Step 3: Freeze the corpus and separate labels
Create one manifest per corpus, with stable IDs, hashes and scope. Use family-based split so similar samples do not leak into holdout. Keep evaluator-only labels and answer keys separate from agent inputs. Include clean/minified/generic-obfuscation negatives, synthetic malformed data and multiple protected seeds/configurations where supported. Document minimum corpus targets in PRD and actual sample counts. Do not tune thresholds on the holdout. Freeze the evaluation threshold before scoring; label unknown/abstain separately and include them in denominator.

## Step 4: Execute regression gates
| Command target | Purpose | Required evidence |
|---|---|---|
| npm ci | reproducible dependencies | exit code, lock hash, node/npm versions |
| npm run lint; npm run typecheck | source correctness | logs, exit codes |
| npm run build | compiled CLI/MCP | build output and paths |
| npm test | unit and safety regressions | test summary, failed IDs |
| npm run test:integration | real CLI/MCP, worker limits | protocol and isolation test results |
| npm run fixtures:generate | approved fixture corpus | manifest and hashes, generator version |
| npm run benchmark:quick | offline repeatable experiment plumbing | JSONL attempts and summary, label offline |
| npm run benchmark:agent | optional real agent experiment | opt-in budget, metered usage, paired runs |

Implement scripts and machine-readable test output before documenting usage. A script missing or skipped is not a pass. Run each command independently; don't rely on the final command's exit status for the whole sequence. For cancellation, worker crashes, sandbox absence and resource exhaustion, assert structured status and cleanup. Test final report access under limits. Run test suites from a clean install or document environment limitations.

## Step 5: Agent experiment protocol
Use four matched cells: clean baseline, protected baseline, clean BLC, protected BLC. Same agent/model and allowed test access, same task questions and comparable budgets; only intervention differs. Fresh sessions; randomized pre-recorded order; minimum three repeats per cell for exploratory study. A separate Skill-only arm may isolate effect of MCP. Require explicit spend cap, no automatic paid inference. Record provider usage as reported; missing metrics null. Do not infer exact tokens from output bytes. All runs including failure/timeout/abstention remain in raw records. Evaluate independent answers and coverage; do not count unverified guesses as success. Report precision/recall, false verified claims, claim coverage, task completion, resource use, and paired comparisons. Lower costs with materially reduced coverage are not a clean improvement.

## Step 6: Interpret gates
A01/A02/A04 safety regressions must pass for enabled operations. A03 requires true BLA-protected fixtures before making BLA-specific detection claims. A06 is limited to tested toy semantics, not proof of arbitrary program equivalence. A07 requires a demonstrated sandbox and independent oracle; otherwise execution disabled. A10 mock experiments test the harness, not model performance. A11 requires actual MCP client discovery/call, not just unit tests of handlers. A12 applies independently to each advertised format. Thresholds in PRD are release goals; report misses and sample size rather than changing the targets.

## Required reading checkpoints
Before P0.2: official BLA README/architecture and relevant source modules. Before P2.5: pinned CLI help, upstream test examples and scope. Before P5: independent issue #319 in full, PRD metrics and TESTING sections 4–7. Before P6: capability map and delivery requirements. Record references, commit, accessed date and what was observed in upstream-review.md; separate inspected source from untested claims.
