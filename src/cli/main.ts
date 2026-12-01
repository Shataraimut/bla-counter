#!/usr/bin/env node
import { promises as fsp } from "node:fs";
import { createDefaultService } from "../core/service.js";
import type { BlcService } from "../core/service.js";
import type { Envelope } from "../core/schemas.js";

const EXIT_OK = 0;
const EXIT_INTERNAL = 1;
const EXIT_PARTIAL = 2;
const EXIT_REFUSED = 3;
const EXIT_TEST_FAILED = 4;

function statusExit(env: Envelope<unknown>): number {
  if (env.status === "ok") return EXIT_OK;
  if (env.status === "partial") return EXIT_PARTIAL;
  if (env.status === "refused") return EXIT_REFUSED;
  return EXIT_INTERNAL;
}

function emit(env: Envelope<unknown>): void {
  process.stdout.write(JSON.stringify(env, null, 2) + "\n");
}

function usage(): string {
  return `usage:
  lla doctor
  lla detect   <scopeId> <target>
  lla inspect  <scopeId> <target>
  lla test     <scopeId> <target> <planId>
  lla unseal   <scopeId> <target> <planId>
  lla recover  <scopeId> <target> <planId>
  lla report   <scopeId> <target>
  lla benchmark [--manifest <path>] [--jsonl <path>]
  lla mcp
`;
}

function flagValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  return args[index + 1];
}

async function openSession(service: BlcService, scopeId: string | undefined, target: string | undefined) {
  if (!scopeId || !target) {
    process.stderr.write(usage());
    process.exitCode = EXIT_INTERNAL;
    return null;
  }
  const opened = await service.open({ scopeId, target });
  if (opened.status !== "ok" || !opened.data) {
    emit(opened);
    process.exitCode = statusExit(opened);
    return null;
  }
  return opened;
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const service = createDefaultService();

  switch (command) {
    case "doctor": {
      const env = await service.doctor();
      emit(env);
      process.exitCode = statusExit(env);
      return;
    }
    case "detect": {
      const opened = await openSession(service, args[0], args[1]);
      if (!opened) return;
      const env = await service.detect({ sessionId: opened.data!.sessionId });
      emit(env);
      process.exitCode = statusExit(env);
      return;
    }
    case "inspect": {
      const opened = await openSession(service, args[0], args[1]);
      if (!opened) return;
      const env = await service.inspect({ sessionId: opened.data!.sessionId });
      emit(env);
      process.exitCode = statusExit(env);
      return;
    }
    case "test": {
      const opened = await openSession(service, args[0], args[1]);
      if (!opened) return;
      const planId = args[2];
      if (!planId) {
        process.stderr.write(usage());
        process.exitCode = EXIT_INTERNAL;
        return;
      }
      const env = await service.test({ sessionId: opened.data!.sessionId, planId });
      emit(env);
      const run = (env.data as { run?: { failed: number; timedOut: number } } | null)?.run;
      process.exitCode = run && run.failed + run.timedOut > 0 ? EXIT_TEST_FAILED : statusExit(env);
      return;
    }
    case "unseal": {
      const opened = await openSession(service, args[0], args[1]);
      if (!opened) return;
      const planId = args[2];
      if (!planId) {
        process.stderr.write(usage());
        process.exitCode = EXIT_INTERNAL;
        return;
      }
      const env = await service.unseal({ sessionId: opened.data!.sessionId, planId });
      emit(env);
      process.exitCode = statusExit(env);
      return;
    }
    case "recover": {
      const opened = await openSession(service, args[0], args[1]);
      if (!opened) return;
      const planId = args[2];
      if (!planId) {
        process.stderr.write(usage());
        process.exitCode = EXIT_INTERNAL;
        return;
      }
      const env = await service.recover({ sessionId: opened.data!.sessionId, planId });
      emit(env);
      process.exitCode = statusExit(env);
      return;
    }
    case "report": {
      const opened = await openSession(service, args[0], args[1]);
      if (!opened) return;
      const env = await service.report({ sessionId: opened.data!.sessionId });
      emit(env);
      process.exitCode = statusExit(env);
      return;
    }
    case "benchmark": {
      const manifestPath = flagValue(args, "--manifest");
      const env = await service.benchmark(manifestPath ? { manifestPath } : {});
      const jsonlPath = flagValue(args, "--jsonl");
      if (jsonlPath && env.status === "ok" && env.data) {
        const data = env.data as unknown as { manifestId: string; attempts?: Record<string, unknown>[] };
        const attempts = data.attempts ?? [];
        const lines = attempts.map((attempt) =>
          JSON.stringify({ record: "attempt", mode: "offline-mock", tokensMeasured: null, manifestId: data.manifestId, ...attempt }),
        );
        lines.push(JSON.stringify({ record: "summary", ...data }));
        await fsp.writeFile(jsonlPath, lines.join("\n") + "\n", "utf8");
      }
      emit(env);
      process.exitCode = statusExit(env);
      return;
    }
    case "mcp": {
      const { startMcpServer } = await import("../mcp/server.js");
      await startMcpServer();
      return;
    }
    default: {
      process.stderr.write(usage());
      process.exitCode = EXIT_INTERNAL;
    }
  }
}

main().catch((err) => {
  process.stderr.write(`lla failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exitCode = EXIT_INTERNAL;
});
