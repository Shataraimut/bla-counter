import type { Assertion } from "../core/schemas.js";

export interface OracleOutcome {
  ok: boolean;
  value?: unknown;
  error?: string;
}

const int32 = (n: number): number => n | 0;
const u32 = (n: number): number => n >>> 0;

function arith(args: unknown[]): OracleOutcome {
  const [op, a, b] = args;
  if (typeof op !== "string" || typeof a !== "number" || typeof b !== "number") {
    return { ok: false, error: "arith expects (op, a, b)" };
  }
  const x = int32(a);
  const y = int32(b);
  const r = y & 31;
  switch (op) {
    case "add":
      return { ok: true, value: int32(x + y) };
    case "sub":
      return { ok: true, value: int32(x - y) };
    case "mul":
      return { ok: true, value: Math.imul(x, y) };
    case "xor":
      return { ok: true, value: x ^ y };
    case "or":
      return { ok: true, value: x | y };
    case "and":
      return { ok: true, value: x & y };
    case "shl":
      return { ok: true, value: x << r };
    case "shr":
      return { ok: true, value: x >> r };
    case "ushr":
      return { ok: true, value: u32(x >>> r) };
    case "rotl":
      return { ok: true, value: r === 0 ? x : (x << r) | (x >>> (32 - r)) };
    default:
      return { ok: false, error: `unknown arith op: ${op}` };
  }
}

function collapse(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

function strings(fn: string, args: unknown[]): OracleOutcome {
  const [input, n] = args;
  if (typeof input !== "string") {
    return { ok: false, error: "strings expects (input, n?)" };
  }
  if (fn === "format") return { ok: true, value: collapse(input) };
  if (fn === "truncate") {
    if (typeof n !== "number" || !Number.isFinite(n)) return { ok: false, error: "truncate needs numeric n" };
    const limit = Math.max(0, Math.floor(n));
    return { ok: true, value: input.slice(0, limit) };
  }
  return { ok: false, error: `unknown string op: ${fn}` };
}

const STATE_TRANSITIONS: Record<string, Record<string, string>> = {
  idle: { arm: "armed" },
  armed: { fire: "done", disarm: "idle" },
  done: { reset: "idle" },
};

function state(args: unknown[]): OracleOutcome {
  const [from, input] = args;
  if (typeof from !== "string" || typeof input !== "string") {
    return { ok: false, error: "step expects (state, input)" };
  }
  const row = STATE_TRANSITIONS[from];
  if (!row) return { ok: false, error: `unknown state: ${from}` };
  return { ok: true, value: row[input] ?? from };
}

const ORACLES: Record<string, (assertion: Assertion) => OracleOutcome> = {
  "oracle.arith.v1": (a) => arith(a.args),
  "oracle.strings.v1": (a) => strings(a.fn, a.args),
  "oracle.state.v1": (a) => state(a.args),
};

export const ORACLE_IDS = Object.keys(ORACLES);

export function oracleEvaluate(oracleId: string, assertion: Assertion): OracleOutcome {
  const fn = ORACLES[oracleId];
  if (!fn) return { ok: false, error: `unknown oracle: ${oracleId}` };
  try {
    return fn(assertion);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "oracle failure" };
  }
}

export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
