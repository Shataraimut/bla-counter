# Counterfactual recovery — measured over the real BLA corpus

Method: D017. Command per artifact: `node dist/cli/main.js recover synthetic-lab <target> <planId>`.
Every slice was re-verified against the full registered plan after writing (`verification.passed`).

| fixture | plan | status | original B | recovered B | ratio | deletions | rounds | plan verification | wall s |
|---|---|---|---|---|---|---|---|---|---|
| bla-real-arith-balanced-s1 | arith-plan | ok | 92082 | 8639 | 9.4% | 952 | 8 | 10/10 passed, 0 failed | 24.3 |
| bla-real-arith-bankrupt-s1 | arith-plan | ok | 200492 | 42310 | 21.1% | 1727 | 6 | 10/10 passed, 0 failed | 58.7 |
| bla-real-arith-balanced-s2 | arith-plan | ok | 93659 | 8684 | 9.3% | 952 | 8 | 10/10 passed, 0 failed | 24.8 |
| bla-real-arith-bankrupt-s2 | arith-plan | ok | 202255 | 42962 | 21.2% | 1727 | 6 | 10/10 passed, 0 failed | 54.8 |
| bla-real-strings-balanced-s1 | strings-plan | ok | 92609 | 7858 | 8.5% | 957 | 8 | 5/5 passed, 0 failed | 6.1 |
| bla-real-strings-bankrupt-s1 | strings-plan | ok | 171197 | 10264 | 6.0% | 1734 | 8 | 5/5 passed, 0 failed | 17.0 |
| bla-real-strings-balanced-s2 | strings-plan | ok | 93033 | 7949 | 8.5% | 957 | 8 | 5/5 passed, 0 failed | 6.1 |
| bla-real-strings-bankrupt-s2 | strings-plan | ok | 172046 | 10359 | 6.0% | 1734 | 8 | 5/5 passed, 0 failed | 16.5 |
| bla-real-state-balanced-s1 | state-plan | ok | 91885 | 7936 | 8.6% | 951 | 8 | 6/6 passed, 0 failed | 6.1 |
| bla-real-state-bankrupt-s1 | state-plan | ok | 176793 | 54286 | 30.7% | 1437 | 6 | 6/6 passed, 0 failed | 17.3 |
| bla-real-state-balanced-s2 | state-plan | ok | 91992 | 8023 | 8.7% | 951 | 8 | 6/6 passed, 0 failed | 6.5 |
| bla-real-state-bankrupt-s2 | state-plan | ok | 177556 | 54450 | 30.7% | 1437 | 6 | 6/6 passed, 0 failed | 17.3 |

Totals: 12 artifacts, 1,655,599 original bytes -> 263,720 recovered bytes (15.9%); 15,516 deletions; 84/84 plan assertions matched on the slices; total wall 255.7 s. Per-artifact ratios span 6.0%–30.7%.

All rows ok with zero failed plan assertions.

Limits: equivalence is bounded to the differential grid (plan assertions plus numeric/empty-string probes);
the plan re-verification is the contract. Stage-1 protect output only; Stage-2 weave/self-seal untested.
