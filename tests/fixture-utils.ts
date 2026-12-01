import { promises as fsp } from "node:fs";
import path from "node:path";
import { ensureFixtures, repoRoot } from "./helpers.js";
import type { FixtureEntry } from "../dist/core/schemas.js";

export async function readManifestEntries(): Promise<FixtureEntry[]> {
  ensureFixtures();
  const raw = await fsp.readFile(path.join(repoRoot, "fixtures", "manifests", "lab.json"), "utf8");
  const manifest = JSON.parse(raw) as { entries: FixtureEntry[] };
  return manifest.entries;
}

export function demoPath(relative: string): string {
  ensureFixtures();
  return path.join(repoRoot, "fixtures", relative);
}
