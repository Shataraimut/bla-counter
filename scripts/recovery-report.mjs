// Build reports/recovery.md from reports/recovery.jsonl produced by
// scripts/recover-all.mjs (one measured row per real artifact).
import { promises as fsp } from "node:fs";

const rows = (await fsp.readFile("reports/recovery.jsonl", "utf8"))
  .split(/\r?\n/)
  .filter((l) => l.trim().length > 0)
  .map((l) => JSON.parse(l));

const allOk = rows.every((r) => r.status === "ok" && r.verification && r.verification.failed === 0 && r.verification.timedOut === 0);
const totalOrig = rows.reduce((a, r) => a + (r.originalBytes ?? 0), 0);
const totalRec = rows.reduce((a, r) => a + (r.recoveredBytes ?? 0), 0);
const lines = [];
lines.push("# Counterfactual recovery — measured over the real BLA corpus");
lines.push("");
lines.push("Method: D017. Command per artifact: `node dist/cli/main.js recover synthetic-lab <target> <planId>`.");
lines.push("Every slice was re-verified against the full registered plan after writing (`verification.passed`).");
lines.push("");
lines.push("| fixture | plan | status | original B | recovered B | ratio | deletions | rounds | plan verification | wall s |");
lines.push("|---|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  const ratio = r.originalBytes && r.recoveredBytes ? ((r.recoveredBytes / r.originalBytes) * 100).toFixed(1) + "%" : "—";
  const ver = r.verification ? `${r.verification.passed}/${r.verification.total} passed, ${r.verification.failed} failed` : "—";
  lines.push(
    `| ${r.fixtureId} | ${r.planId} | ${r.status} | ${r.originalBytes ?? "—"} | ${r.recoveredBytes ?? "—"} | ${ratio} | ${r.acceptedDeletions ?? "—"} | ${r.rounds ?? "—"} | ${ver} | ${r.wallMs ? (r.wallMs / 1000).toFixed(1) : "—"} |`,
  );
}
lines.push("");
lines.push(`Totals: ${rows.length} artifacts, ${totalOrig} original bytes -> ${totalRec} recovered bytes (${((totalRec / totalOrig) * 100).toFixed(1)}%).`);
lines.push("");
lines.push(allOk ? "All rows ok with zero failed plan assertions." : "FAILURES PRESENT — see rows above.");
lines.push("");
lines.push("Limits: equivalence is bounded to the differential grid (plan assertions plus numeric/empty-string probes);");
lines.push("the plan re-verification is the contract. Stage-1 protect output only; Stage-2 weave/self-seal untested.");
await fsp.writeFile("reports/recovery.md", lines.join("\n") + "\n", "utf8");
console.log("wrote reports/recovery.md", allOk ? "ALL OK" : "FAILURES");
