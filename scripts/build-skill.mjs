// Assemble the portable skill directory: canonical docs copied from the repository
// root into skills/bla-counter/references with a hash manifest for consistency tests.
import { promises as fsp } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOT = process.cwd();
const SKILL_DIR = path.join(ROOT, "skills", "bla-counter");

const COPIES = [
  ["SKILL.md", "SKILL.md"],
  ["references/BLA-ARCHITECTURE.md", "references/BLA-ARCHITECTURE.md"],
  ["references/TESTING.md", "references/TESTING.md"],
  ["docs/upstream-review.md", "references/UPSTREAM-REVIEW.md"],
  ["PRD.md", "references/PRD.md"],
];

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function main() {
  await fsp.rm(SKILL_DIR, { recursive: true, force: true });
  const files = {};
  for (const [from, to] of COPIES) {
    const source = await fsp.readFile(path.join(ROOT, from));
    const target = path.join(SKILL_DIR, to);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, source);
    files[to] = { sha256: sha256(source), bytes: source.length };
  }
  const manifest = {
    schemaVersion: "1.0",
    package: "bla-counter-skill",
    generatorVersion: "0.1.0",
    generatedFrom: "canonical repository documents",
    files,
  };
  await fsp.writeFile(path.join(SKILL_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  process.stdout.write(`skill packaged: ${Object.keys(files).length} files under skills/bla-counter\n`);
}

main().catch((err) => {
  process.stderr.write(`skill packaging failed: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exitCode = 1;
});
