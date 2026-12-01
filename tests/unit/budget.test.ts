import { describe, expect, it } from "vitest";
import { BUDGET_PROFILES, BudgetGovernor } from "../../dist/core/budget.js";
import { BlcError } from "../../dist/core/errors.js";

function isBlc(err: unknown, code: string): boolean {
  return err instanceof BlcError && err.code === code;
}

describe("budget governor", () => {
  it("enforces the call ceiling", () => {
    const profile = { ...BUDGET_PROFILES.default, maxCalls: 2 };
    const governor = new BudgetGovernor(profile);
    governor.startCall();
    governor.startCall();
    try {
      governor.startCall();
      expect.unreachable("third call should exceed the ceiling");
    } catch (err) {
      expect(isBlc(err, "BUDGET_EXCEEDED")).toBe(true);
    }
  });

  it("accounts bytes strictly and partial charges clamp to the remaining budget", () => {
    const profile = { ...BUDGET_PROFILES.default, maxBytesRead: 100 };
    const governor = new BudgetGovernor(profile);
    governor.chargeBytes(60);
    expect(governor.chargeBytesPartial(60)).toBe(40);
    expect(governor.remainingBytes()).toBe(0);
    try {
      governor.chargeBytes(1);
      expect.unreachable("charge past the ceiling must fail");
    } catch (err) {
      expect(isBlc(err, "BUDGET_EXCEEDED")).toBe(true);
    }
  });

  it("fails the wall clock deterministically with an injected clock", () => {
    let now = 0;
    const profile = { ...BUDGET_PROFILES.default, maxWallMs: 1000 };
    const governor = new BudgetGovernor(profile, () => now);
    now = 999;
    governor.checkWall();
    now = 1001;
    try {
      governor.checkWall();
      expect.unreachable("wall clock breach must fail");
    } catch (err) {
      expect(isBlc(err, "BUDGET_EXCEEDED")).toBe(true);
    }
  });

  it("records worker wall time and exposes a usage snapshot with null token metrics", () => {
    const governor = new BudgetGovernor(BUDGET_PROFILES.default);
    governor.startCall();
    governor.recordWorkerWall(123.4);
    const usage = governor.usage();
    expect(usage.calls).toBe(1);
    expect(usage.workerWallMs).toBe(123);
    expect(usage.tokensMeasured).toBeNull();
  });
});
