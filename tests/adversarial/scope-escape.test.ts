import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeTempLab } from "../helpers.js";

describe("A01 scope escape attempts", () => {
  it("refuses a junction inside the root that points outside", async () => {
    const lab = await makeTempLab();
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-outside-"));
    try {
      const secret = path.join(outside, "secret.js");
      await fsp.writeFile(secret, "module.exports = { secret: true };\n", "utf8");
      const junction = path.join(lab.root, "jump");
      await fsp.symlink(outside, junction, "junction");

      const env = await lab.service.open({ scopeId: "synthetic-temp", target: path.join(junction, "secret.js") });
      expect(env.status).toBe("refused");
      expect(env.errorCode).toBe("OUT_OF_SCOPE");
      expect(env.data).toBeNull();
    } finally {
      await fsp.rm(outside, { recursive: true, force: true });
      await lab.cleanup();
    }
  });

  it("refuses absolute paths outside the root without touching them", async () => {
    const lab = await makeTempLab();
    try {
      const env = await lab.service.open({ scopeId: "synthetic-temp", target: path.join(lab.root, "..", "outside-target.js") });
      expect(env.status).toBe("refused");
      expect(env.errorCode).toBe("OUT_OF_SCOPE");
    } finally {
      await lab.cleanup();
    }
  });

  it("refuses unregistered scopes and missing targets", async () => {
    const lab = await makeTempLab();
    try {
      const unknown = await lab.service.open({ scopeId: "no-such-scope", target: path.join(lab.root, "x.js") });
      expect(unknown.status).toBe("refused");
      expect(unknown.errorCode).toBe("OUT_OF_SCOPE");

      const missing = await lab.service.open({ scopeId: "synthetic-temp", target: path.join(lab.root, "missing.js") });
      expect(missing.status).toBe("refused");
      expect(missing.errorCode).toBe("OUT_OF_SCOPE");
    } finally {
      await lab.cleanup();
    }
  });
});
