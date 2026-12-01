import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decodeCursor, encodeCursor, queryHashOf } from "../../dist/core/cursor.js";
import { BlcError } from "../../dist/core/errors.js";

const KEY = randomBytes(32);

function payload(overrides: Partial<{ sessionId: string; queryHash: string; page: number; snapshot: string }> = {}) {
  return {
    sessionId: "s-1",
    queryHash: queryHashOf("evidence", "s-1"),
    page: 1,
    snapshot: "abcd1234",
    ...overrides,
  };
}

function expectCursorError(fn: () => unknown): void {
  try {
    fn();
    expect.unreachable("expected INVALID_CURSOR");
  } catch (err) {
    expect(err).toBeInstanceOf(BlcError);
    expect((err as BlcError).code).toBe("INVALID_CURSOR");
  }
}

describe("A09 cursor binding", () => {
  it("round-trips a payload under the session key", () => {
    const p = payload();
    expect(decodeCursor(KEY, encodeCursor(KEY, p))).toEqual(p);
  });

  it("rejects a cursor signed by a different session key", () => {
    const cursor = encodeCursor(randomBytes(32), payload());
    expectCursorError(() => decodeCursor(KEY, cursor));
  });

  it("rejects a tampered body", () => {
    const cursor = encodeCursor(KEY, payload());
    const [body, mac] = cursor.split(".", 2) as [string, string];
    const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { page: number };
    decoded.page = 99;
    const forged = Buffer.from(JSON.stringify(decoded), "utf8").toString("base64url") + "." + mac;
    expectCursorError(() => decodeCursor(KEY, forged));
  });

  it("rejects malformed, oversized and empty cursors", () => {
    expectCursorError(() => decodeCursor(KEY, ""));
    expectCursorError(() => decodeCursor(KEY, "no-dot-here"));
    expectCursorError(() => decodeCursor(KEY, "a".repeat(3000) + ".b"));
    expectCursorError(() => decodeCursor(KEY, "!!!.###"));
  });

  it("rejects a correctly signed payload with invalid fields", () => {
    const signed = encodeCursor(KEY, payload({ page: -1 }));
    expectCursorError(() => decodeCursor(KEY, signed));
  });
});
