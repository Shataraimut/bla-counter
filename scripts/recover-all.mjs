// Run counterfactual recovery over every entry in the real-BLA manifest through
// the public CLI, one artifact at a time, and append measured rows to a JSONL file.
import { spawnSync } from "node:child_process";
import { promises as fsp } from "node:fs";

const manifest = JSON.parse(await fsp.readFile("fixtures/manifests/bla-real.json", "utf8"));
await fsp.writeFile("reports/recovery.jsonl", "", "utf8");
const out = [];
for (const entry of manifest.entries) {
  const target = "fixtures/" + entry.path;
  const started = Date.now();
  const run = spawnSync(process.execPath, ["dist/cli/main.js", "recover", "synthetic-lab", target, entry.planId], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 600000,
  });
  const raw = run.stdout || "";
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  let env;
  try {
    env = first >= 0 && last > first ? JSON.parse(raw.slice(first, last + 1)) : { status: "no-output" };
  } catch {
    env = { status: "unparseable-output" };
  }
  const d = env.data ?? {};
  out.push({
    fixtureId: entry.fixtureId,
    planId: entry.planId,
    status: env.status,
    originalBytes: d.originalBytes ?? null,
    recoveredBytes: d.recoveredBytes ?? null,
    acceptedDeletions: d.acceptedDeletions ?? null,
    rounds: d.rounds ?? null,
    gridSize: d.gridSize ?? null,
    verification: d.verification ?? null,
    wallMs: Date.now() - started,
  });
  console.log(JSON.stringify(out[out.length - 1]));
  await fsp.appendFile("reports/recovery.jsonl", JSON.stringify(out[out.length - 1]) + "\n", "utf8");
}
const okAll = out.every((r) => r.status === "ok" && r.verification?.failed === 0 && r.verification?.timedOut === 0);
console.log(okAll ? "ALL OK" : "FAILURES PRESENT");
