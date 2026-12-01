import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BlcService } from "../dist/core/service.js";
import type { Envelope } from "../dist/core/schemas.js";

export const repoRoot = process.cwd();

let fixturesReady = false;

export function ensureFixtures(): void {
  if (fixturesReady) return;
  const manifestPath = path.join(repoRoot, "fixtures", "manifests", "lab.json");
  const generatedDir = path.join(repoRoot, "fixtures", "generated");
  if (!existsSync(manifestPath) || !existsSync(generatedDir)) {
    if (!existsSync(path.join(repoRoot, "dist", "fixtures", "generate.js"))) {
      throw new Error("dist is missing; run `npm run build` before the test suite");
    }
    execFileSync(process.execPath, ["dist/fixtures/generate.js"], { cwd: repoRoot, stdio: "pipe" });
  }
  fixturesReady = true;
}

export function generatedPath(relative: string): string {
  ensureFixtures();
  return path.join(repoRoot, "fixtures", "generated", relative);
}

export interface TempLab {
  root: string;
  scopeDir: string;
  fixturesDir: string;
  service: BlcService;
  write(relPath: string, content: string | Buffer): Promise<string>;
  cleanup(): Promise<void>;
}

export async function makeTempLab(options?: { sandboxEnabled?: boolean }): Promise<TempLab> {
  ensureFixtures();
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-test-"));
  const scopeDir = path.join(root, "scopes");
  await fsp.mkdir(scopeDir, { recursive: true });
  const scope = {
    schemaVersion: "1.0",
    scopeId: "synthetic-temp",
    enabled: true,
    authorizationReference: "vitest temporary lab scope for synthetic fixtures",
    approvedRoot: "..",
    targets: [],
    allowedOperations: ["detect", "inventory", "inspect", "integrity", "test", "unseal", "recover", "report"],
    registeredTestPlanIds: ["arith-plan", "strings-plan", "state-plan", "timeout-plan"],
    budgetProfile: "lab",
    networkAllowed: false,
    trustedKeys: [],
  };
  await fsp.writeFile(path.join(scopeDir, "temp.json"), JSON.stringify(scope, null, 2), "utf8");
  const fixturesDir = path.join(repoRoot, "fixtures");
  const service = new BlcService({ scopeDir, fixturesDir, sandboxEnabled: options?.sandboxEnabled ?? true });
  return {
    root,
    scopeDir,
    fixturesDir,
    service,
    async write(relPath, content) {
      const abs = path.join(root, relPath);
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.writeFile(abs, content);
      return abs;
    },
    async cleanup() {
      await fsp.rm(root, { recursive: true, force: true });
    },
  };
}

export async function copyGenerated(relative: string, lab: TempLab, destName: string): Promise<string> {
  const source = generatedPath(relative);
  const content = await fsp.readFile(source);
  return lab.write(path.join("targets", destName), content);
}

export function runCli(args: string[], env: NodeJS.ProcessEnv = {}): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, ["dist/cli/main.js", ...args], {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 120_000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

export function parseEnvelope(stdout: string): Envelope<unknown> {
  const text = stdout.trim();
  if (!text) throw new Error("empty stdout");
  return JSON.parse(text) as Envelope<unknown>;
}

export async function readJson<T>(relative: string): Promise<T> {
  ensureFixtures();
  const raw = await fsp.readFile(path.join(repoRoot, "fixtures", relative), "utf8");
  return JSON.parse(raw) as T;
}
