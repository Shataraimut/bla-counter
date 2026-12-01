import { spawn } from "node:child_process";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { evaluatePlaintext, tryDecrypt, type DecryptAttempt, type KeyCandidate } from "./decrypt.js";

const WORKER_PATH = fileURLToPath(new URL("../../sandbox/unseal-loader-worker.mjs", import.meta.url));
const MAX_LOADERS = 3;
const MAX_BLOBS = 2;
const MAX_BLOB_BYTES = 8 * 1024 * 1024;
const MAX_LOADER_CHARS = 512 * 1024;
const STDOUT_CAP = 26 * 1024 * 1024;
const KILL_GRACE_MS = 1500;

export interface LoaderEvalOutcome {
  status: "ok" | "unavailable" | "timeout" | "error";
  calls: number;
  keysCaptured: number;
  attempts: DecryptAttempt[];
  detail?: string;
}

interface RawDecipherCall {
  scheme?: unknown;
  algo?: unknown;
  keyHex?: unknown;
  plaintextB64?: unknown;
}

function fingerprintOf(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}

async function runOneLoader(
  loaderSource: string,
  blobs: { name: string; bytes: Buffer }[],
  timeoutMs: number,
): Promise<{ status: LoaderEvalOutcome["status"]; calls: RawDecipherCall[]; detail?: string }> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-loader-"));
  try {
    const requestPath = path.join(dir, "request.json");
    await fsp.writeFile(
      requestPath,
      JSON.stringify({
        loaderSource,
        ciphertexts: blobs.map((b) => ({ name: b.name, b64: b.bytes.toString("base64") })),
        timeoutMs,
      }),
      "utf8",
    );
    return await new Promise((resolve) => {
      let settled = false;
      let stdout = "";
      let stderr = "";
      const finish = (value: { status: LoaderEvalOutcome["status"]; calls: RawDecipherCall[]; detail?: string }): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      let child;
      try {
        child = spawn(
          process.execPath,
          ["--permission", `--allow-fs-read=${WORKER_PATH}`, `--allow-fs-read=${requestPath}`, "--no-warnings", WORKER_PATH, requestPath],
          { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
        );
      } catch (err) {
        resolve({ status: "error", calls: [], detail: err instanceof Error ? err.message : "spawn failed" });
        return;
      }
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish({ status: "timeout", calls: [], detail: "loader-eval worker exceeded its wall limit and was killed" });
      }, Math.max(500, timeoutMs) + KILL_GRACE_MS);
      child.stdout.on("data", (chunk: Buffer) => {
        if (stdout.length < STDOUT_CAP) stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < 4096) stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => finish({ status: "error", calls: [], detail: err.message }));
      child.on("close", (code) => {
        const lines = stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
        const last = lines.length > 0 ? lines[lines.length - 1]! : "";
        let parsed: { status?: unknown; detail?: unknown; decipherCalls?: unknown };
        try {
          parsed = JSON.parse(last) as typeof parsed;
        } catch {
          finish({
            status: "error",
            calls: [],
            detail: `loader-eval produced no parseable result (exit ${code ?? "?"}): ${stderr.slice(0, 200)}`,
          });
          return;
        }
        const calls = Array.isArray(parsed.decipherCalls) ? (parsed.decipherCalls as RawDecipherCall[]) : [];
        if (parsed.status === "ok") {
          finish({ status: "ok", calls });
        } else if (parsed.status === "timeout") {
          finish({ status: "timeout", calls, detail: typeof parsed.detail === "string" ? parsed.detail : "vm timeout" });
        } else {
          finish({ status: "error", calls, detail: typeof parsed.detail === "string" ? parsed.detail : "loader-eval error" });
        }
      });
    });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Keys are derived by executing the loader itself inside the permission-model sandbox —
// never on the host, never against the real filesystem. Capture happens at the
// createDecipheriv boundary, so any derivation the loader performs is observed.
export async function runLoaderEval(options: {
  loaders: string[];
  blobs: { name: string; bytes: Buffer }[];
  digests: string[];
  sandboxEnabled: boolean;
  timeoutMs?: number;
}): Promise<LoaderEvalOutcome> {
  if (!options.sandboxEnabled) {
    return { status: "unavailable", calls: 0, keysCaptured: 0, attempts: [], detail: "sandbox disabled on this host" };
  }
  const loaders = options.loaders.filter((l) => typeof l === "string" && l.length > 0).slice(0, MAX_LOADERS);
  const blobs = options.blobs
    .filter((b) => b.bytes.length >= 64 && b.bytes.length <= MAX_BLOB_BYTES)
    .slice(0, MAX_BLOBS);
  if (loaders.length === 0 || blobs.length === 0) {
    return { status: "unavailable", calls: 0, keysCaptured: 0, attempts: [], detail: "no loader candidates or ciphertext blobs to evaluate" };
  }

  const digestSet = new Set(options.digests);
  const timeoutMs = options.timeoutMs ?? 5000;
  let calls = 0;
  let keysCaptured = 0;
  let status: LoaderEvalOutcome["status"] = "ok";
  let detail: string | undefined;
  const attempts: DecryptAttempt[] = [];
  const seenPlaintexts = new Set<string>();

  for (const loaderSource of loaders) {
    if (status === "timeout") break;
    const raw = await runOneLoader(loaderSource.slice(0, MAX_LOADER_CHARS), blobs, timeoutMs);
    if (raw.status === "timeout") status = "timeout";
    if (raw.status === "error" && raw.detail) detail = raw.detail;
    calls += raw.calls.length;
    for (const call of raw.calls) {
      const keyHex = typeof call.keyHex === "string" ? call.keyHex : "";
      let key: KeyCandidate | null = null;
      if (/^[0-9a-f]+$/i.test(keyHex) && keyHex.length % 2 === 0) {
        const bytes = Buffer.from(keyHex, "hex");
        if (bytes.length === 16 || bytes.length === 32) {
          key = { bytes, fingerprint: fingerprintOf(bytes), source: "loader-eval" };
          keysCaptured += 1;
        }
      }
      const plaintextB64 = typeof call.plaintextB64 === "string" ? call.plaintextB64 : null;
      if (plaintextB64) {
        const plaintext = Buffer.from(plaintextB64, "base64");
        const sha = createHash("sha256").update(plaintext).digest("hex");
        if (!seenPlaintexts.has(sha)) {
          const verdict = evaluatePlaintext(plaintext, digestSet);
          if (verdict) {
            seenPlaintexts.add(sha);
            const algo = typeof call.algo === "string" ? call.algo : "unknown";
            attempts.push({
              scheme: `loader-eval:${algo}`,
              keyFingerprint: key ? key.fingerprint : "-",
              plaintext,
              printable: verdict.printable,
              jsSignals: verdict.jsSignals,
              digestMatched: verdict.digestMatched,
            });
          }
        }
        continue;
      }
      if (key) {
        for (const blob of blobs) {
          const attempt = tryDecrypt(blob.bytes, { keys: [key], digests: options.digests });
          if (attempt) {
            const sha = createHash("sha256").update(attempt.plaintext).digest("hex");
            if (!seenPlaintexts.has(sha)) {
              seenPlaintexts.add(sha);
              attempts.push({ ...attempt, scheme: `loader-eval:${attempt.scheme}` });
            }
          }
        }
      }
    }
  }

  return { status, calls, keysCaptured, attempts, detail };
}
