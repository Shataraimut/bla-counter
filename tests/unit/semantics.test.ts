import { describe, expect, it } from "vitest";
import { proveIdentity } from "../../dist/verification/semantics.js";

describe("toy int32 semantics", () => {
  it("proves identities that hold across the enumerated int32 grid", () => {
    expect(proveIdentity("x * 2", "x << 1").status).toBe("proved");
    expect(proveIdentity("(x + 1) - x", "1").status).toBe("proved");
    expect(proveIdentity("x ^ 0", "x").status).toBe("proved");
    expect(proveIdentity("x | 0", "x").status).toBe("proved");
    expect(proveIdentity("(a ^ b) ^ b", "a").status).toBe("proved");
  });

  it("refutes non-equivalences with a counterexample from the domain", () => {
    const mod = proveIdentity("x % 2", "x & 1");
    expect(mod.status).toBe("refuted");
    expect(mod.counterexample).toBeDefined();
    const shift = proveIdentity("x >> 1", "x >>> 1");
    expect(shift.status).toBe("refuted");
  });

  it("reports unknown for unsupported syntax instead of guessing", () => {
    const division = proveIdentity("x / 2", "x >> 1");
    expect(division.status).toBe("unknown");
    const call = proveIdentity("Math.abs(x)", "x");
    expect(call.status).toBe("unknown");
    const unbounded = proveIdentity("a + b + c", "c + b + a");
    expect(unbounded.status).toBe("unknown");
  });

  it("bounds the enumeration domain and reports its size", () => {
    const result = proveIdentity("x + y", "y + x");
    expect(result.status).toBe("proved");
    expect(result.domainSize).toBeGreaterThan(0);
  });
});
