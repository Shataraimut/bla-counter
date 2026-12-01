import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { createCipheriv, createHash } from "node:crypto";
import { repoRoot, ensureFixtures } from "../helpers.js";
import { extractContainers } from "../../dist/unseal/containers.js";
import { harvestKeyMaterial, tryDecrypt } from "../../dist/unseal/decrypt.js";
import { unsealBuffer } from "../../dist/unseal/unseal.js";

ensureFixtures();

function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

const miniModule =
  "module.exports = { add: (a, b) => (a + b) | 0, sub: function (a, b) { return (a - b) | 0; } };\n" +
  "function helper(x) { const y = x * 2; let z = y + 1; return z; }\n";

async function sealedFixturePath(fixtureId: string): Promise<string> {
  const raw = await fsp.readFile(path.join(repoRoot, "fixtures", "manifests", "lab.json"), "utf8");
  const manifest = JSON.parse(raw) as { entries: { fixtureId: string; path: string }[] };
  const entry = manifest.entries.find((e) => e.fixtureId === fixtureId);
  if (!entry) throw new Error(`fixture ${fixtureId} missing`);
  return path.join(repoRoot, "fixtures", entry.path);
}

describe("unseal primitives", () => {
  it("harvests embedded keys and declared digests from loader-shaped text", () => {
    const key = createHash("sha256").update("harvest-unit-key").digest();
    const digest = sha256Hex(Buffer.from(miniModule, "utf8"));
    const loader = `const KEY = "${key.toString("hex")}";\nconst D = "${digest}";\nconst K2 = Buffer.from("${key.toString("base64")}", "base64");\n`;
    const harvest = harvestKeyMaterial([loader]);
    expect(harvest.keys.length).toBeGreaterThanOrEqual(1);
    expect(harvest.digests).toContain(digest);
    expect(harvest.keys.some((k) => k.bytes.equals(key))).toBe(true);
  });

  it("accepts a correct AES-256-GCM payload and confirms the declared digest", () => {
    const plaintext = Buffer.from(miniModule, "utf8");
    const key = createHash("sha256").update("aes-unit-key").digest();
    const iv = createHash("sha256").update("aes-unit-iv").digest().subarray(0, 12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const blob = Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    const harvest = { keys: [{ bytes: key, fingerprint: "fp-aes", source: "hex" as const }], digests: [sha256Hex(plaintext)] };
    const attempt = tryDecrypt(blob, harvest);
    expect(attempt).not.toBeNull();
    expect(attempt!.scheme).toBe("aes-256-gcm");
    expect(attempt!.digestMatched).toBe(sha256Hex(plaintext));
    expect(attempt!.plaintext.equals(plaintext)).toBe(true);
  });

  it("fails closed on a wrong key and on tampered GCM bytes", () => {
    const plaintext = Buffer.from(miniModule, "utf8");
    const key = createHash("sha256").update("aes-unit-key").digest();
    const wrong = createHash("sha256").update("wrong-unit-key").digest();
    const iv = createHash("sha256").update("aes-unit-iv").digest().subarray(0, 12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const blob = Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    const wrongHarvest = { keys: [{ bytes: wrong, fingerprint: "fp-wrong", source: "hex" as const }], digests: [] as string[] };
    expect(tryDecrypt(blob, wrongHarvest)).toBeNull();
    const tampered = Buffer.from(blob);
    tampered[tampered.length - 3] = tampered[tampered.length - 3]! ^ 0xff;
    const goodHarvest = { keys: [{ bytes: key, fingerprint: "fp-aes", source: "hex" as const }], digests: [sha256Hex(plaintext)] };
    expect(tryDecrypt(tampered, goodHarvest)).toBeNull();
  });

  it("accepts a repeating-XOR payload on structural evidence alone", () => {
    const plaintext = Buffer.from(miniModule, "utf8");
    const key = createHash("sha256").update("xor-unit-key").digest().subarray(0, 16);
    const blob = Buffer.alloc(plaintext.length);
    for (let i = 0; i < plaintext.length; i += 1) blob[i] = plaintext[i]! ^ key[i % key.length]!;
    const harvest = { keys: [{ bytes: key, fingerprint: "fp-xor", source: "hex" as const }], digests: [] as string[] };
    const attempt = tryDecrypt(blob, harvest);
    expect(attempt).not.toBeNull();
    expect(attempt!.scheme).toBe("xor");
    expect(attempt!.plaintext.equals(plaintext)).toBe(true);
  });

  it("extracts the asar, zip and raw-marker containers from the generated sealed corpus", async () => {
    const cases: { fixtureId: string; kind: string }[] = [
      { fixtureId: "dev-arith-sealed", kind: "asar" },
      { fixtureId: "dev-strings-sealed", kind: "zip" },
      { fixtureId: "dev-state-sealed", kind: "raw" },
    ];
    for (const testCase of cases) {
      const bytes = await fsp.readFile(await sealedFixturePath(testCase.fixtureId));
      const extraction = extractContainers(bytes);
      expect(extraction.containers.map((c) => c.kind), testCase.fixtureId).toContain(testCase.kind);
      expect(extraction.entries.length, testCase.fixtureId).toBeGreaterThanOrEqual(1);
    }
  });

  it("unseals the generated sealed corpus to digest-confirmed plaintext", async () => {
    for (const fixtureId of ["dev-arith-sealed", "dev-strings-sealed", "dev-state-sealed"]) {
      const bytes = await fsp.readFile(await sealedFixturePath(fixtureId));
      const outcome = unsealBuffer(bytes);
      expect(outcome.mainVirtualPath, fixtureId).not.toBeNull();
      const main = outcome.files.find((f) => f.virtualPath === outcome.mainVirtualPath)!;
      expect(main.kind, fixtureId).toBe("plaintext-js");
      expect(main.digestMatched, fixtureId).not.toBeNull();
      expect(main.data.toString("utf8"), fixtureId).toContain("module.exports");
    }
  });

  it("returns no main module when the ciphertext tail is corrupted", async () => {
    const bytes = Buffer.from(await fsp.readFile(await sealedFixturePath("dev-arith-sealed")));
    bytes[bytes.length - 5] = bytes[bytes.length - 5]! ^ 0xff;
    const outcome = unsealBuffer(bytes);
    expect(outcome.mainVirtualPath).toBeNull();
  });
});
