// Import genuinely BLA-protected artifacts produced by the pinned upstream checkout
// (bla-agents 3.7.0, commit 7eb258f3) into the fixture tree, with per-artifact hashes
// and full provenance. Usage: node scripts/import-bla-real.mjs <upstream-checkout-dir>
import { promises as fsp } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const FAMILIES = ["arith", "strings", "state"];
const SEEDS = [1, 2];
const INTENSITIES = ["balanced", "bankrupt"];
const UPSTREAM_DIR = process.argv[2];

if (!UPSTREAM_DIR) {
  console.error("usage: node scripts/import-bla-real.mjs <upstream-checkout-dir>");
  process.exit(1);
}

async function main() {
  const root = process.cwd();
  const plans = JSON.parse(await fsp.readFile(path.join(root, "fixtures", "plans", "plans.json"), "utf8"));
  const testVectorSha256 = sha256(JSON.stringify(plans.plans.map((p) => ({ planId: p.planId, assertions: p.assertions }))));

  const outRoot = path.join(root, "fixtures", "upstream", "bla-3.7.0");
  const entries = [];
  const provenance = [];

  for (const family of FAMILIES) {
    for (const seedIdx of SEEDS) {
      for (const intensity of INTENSITIES) {
        const fileName = `${family}-${intensity}-bla-lla-verify-${seedIdx}.js`;
        const source = path.join(UPSTREAM_DIR, "work", "out", fileName);
        const content = await fsp.readFile(source);
        const rel = `upstream/bla-3.7.0/seed-${seedIdx}/${family}-${intensity}.js`;
        const dest = path.join(root, "fixtures", rel);
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, content);
        const digest = sha256(content);
        entries.push({
          fixtureId: `bla-real-${family}-${intensity}-s${seedIdx}`,
          family,
          format: "javascript",
          label: "protected-bla-real",
          expectedDetection: "confirmed",
          split: "development",
          seed: seedIdx,
          path: rel,
          sha256: digest,
          planId: `${family}-plan`,
          protectedBy: "bla-agents",
        });
        provenance.push({
          fixtureId: `bla-real-${family}-${intensity}-s${seedIdx}`,
          upstreamFile: `work/out/${fileName}`,
          command: `node dist/cli.js protect work/orig/${family}.js -o work/out/${fileName} --intensity ${intensity} --seed bla-lla-verify-${seedIdx} --json`,
          sha256: digest,
          bytes: content.length,
        });
        process.stdout.write(`imported ${rel} (${content.length} bytes)\n`);
      }
    }
  }

  const manifest = {
    schemaVersion: "1.0",
    manifestId: "bla-real-v370-v1",
    generatedAt: "2026-12-01T00:00:00Z",
    generatorVersion: "bla-agents-3.7.0",
    testVectorSha256,
    entries,
  };
  await fsp.writeFile(path.join(root, "fixtures", "manifests", "bla-real.json"), JSON.stringify(manifest, null, 2) + "\n");

  const provenanceDoc = {
    schemaVersion: "1.0",
    upstream: {
      repository: "https://github.com/qybaihe/bla",
      package: "bla-agents",
      version: "3.7.0",
      commit: "7eb258f3a0148d282d1e4284f612ad54396c49b8",
      install: "git clone --depth 1 + npm ci + npm run build",
    },
    execution: {
      date: "2026-12-01",
      host: "Windows 10.0.26300 x64, Node v24.18.0",
      mode: "protect (Stage-1 CLI shielding); no --llm-directives, no agent weave, no credentials",
      intensities: INTENSITIES,
      seeds: SEEDS.map((n) => `bla-lla-verify-${n}`),
      byteDeterminism: "not byte-identical across reruns with the same seed; each artifact hash is pinned in fixtures/manifests/bla-real.json",
    },
    artifacts: provenance,
  };
  await fsp.writeFile(path.join(outRoot, "PROVENANCE.json"), JSON.stringify(provenanceDoc, null, 2) + "\n");
  process.stdout.write(`manifest: fixtures/manifests/bla-real.json (${entries.length} entries)\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
