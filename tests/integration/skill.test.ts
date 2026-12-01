import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { repoRoot } from "../helpers.js";

interface SkillManifest {
  package: string;
  generatorVersion: string;
  files: Record<string, { sha256: string; bytes: number }>;
}

describe("portable Skill package", () => {
  it("builds with a manifest that matches the shipped bytes", async () => {
    execFileSync(process.execPath, ["scripts/build-skill.mjs"], { cwd: repoRoot, stdio: "pipe" });
    const skillDir = path.join(repoRoot, "skills", "bla-counter");
    const manifestRaw = await fsp.readFile(path.join(skillDir, "manifest.json"), "utf8");
    const manifest = JSON.parse(manifestRaw) as SkillManifest;
    expect(manifest.package).toBe("bla-counter-skill");
    expect(Object.keys(manifest.files)).toContain("SKILL.md");
    expect(Object.keys(manifest.files)).toContain("references/TESTING.md");
    for (const [relative, recorded] of Object.entries(manifest.files)) {
      const content = await fsp.readFile(path.join(skillDir, relative));
      const sha256 = createHash("sha256").update(content).digest("hex");
      expect(sha256, relative).toBe(recorded.sha256);
      expect(content.length, relative).toBe(recorded.bytes);
    }
    const skillMd = await fsp.readFile(path.join(skillDir, "SKILL.md"), "utf8");
    expect(skillMd).toMatch(/blc_open/);
  });
});
