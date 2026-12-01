import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";
import { promises as fsp } from "node:fs";
import path from "node:path";
import type { AdapterObservation, AdapterResult } from "../adapters/javascript.js";

export interface ManifestShape {
  schemaVersion?: unknown;
  artifactId?: unknown;
  sha256?: unknown;
  attestationKind?: unknown;
  publicKeyPem?: unknown;
  signature?: unknown;
  signedAt?: unknown;
}

function fingerprintOf(publicKeyPem: string): string {
  const key = createPublicKey(publicKeyPem);
  const spki = key.export({ type: "spki", format: "der" });
  return createHash("sha256").update(spki).digest("hex");
}

export async function auditIntegrity(
  targetPath: string,
  expectedSha256: string,
  trustedKeyFingerprints: string[],
): Promise<AdapterResult> {
  const manifestPath = targetPath + ".manifest.json";
  const limitations = [
    "A valid signature proves a relationship to a key, not ownership or authorization.",
    "Trusted keys come only from the host scope registry; self-supplied keys are reported untrusted.",
  ];
  let raw: string;
  try {
    raw = await fsp.readFile(manifestPath, "utf8");
  } catch {
    return {
      observations: [
        {
          kind: "integrity-check",
          locator: "manifest",
          method: "readonly-integrity",
          summary: "No adjacent manifest found; integrity is unverifiable beyond the pinned hash.",
          trustClass: "tool-computed",
          detail: { manifest: "absent", pinnedSha256: expectedSha256 },
        },
      ],
      diagnostics: [],
      limitations,
    };
  }

  let manifest: ManifestShape;
  try {
    manifest = JSON.parse(raw) as ManifestShape;
  } catch {
    return {
      observations: [
        {
          kind: "integrity-check",
          locator: "manifest",
          method: "readonly-integrity",
          summary: "Adjacent manifest exists but is not valid JSON.",
          trustClass: "untrusted-artifact",
          detail: { manifest: "malformed" },
        },
      ],
      diagnostics: [{ level: "warning", message: "manifest is not valid JSON" }],
      limitations,
    };
  }

  const shaMatch = typeof manifest.sha256 === "string" && manifest.sha256 === expectedSha256;
  const attestation = manifest.attestationKind === "ed25519" ? "ed25519" : "unsigned";
  const checks: Record<string, unknown>[] = [];
  const observations: AdapterObservation[] = [];

  checks.push({ check: "hash-match", ok: shaMatch, manifestSha256: typeof manifest.sha256 === "string" ? manifest.sha256 : null });

  if (attestation === "ed25519" && typeof manifest.publicKeyPem === "string" && typeof manifest.signature === "string") {
    const payload = { ...manifest } as Record<string, unknown>;
    delete payload.signature;
    const payloadJson = JSON.stringify(payload);
    let signatureValid = false;
    let fingerprint: string | null = null;
    try {
      fingerprint = fingerprintOf(manifest.publicKeyPem);
      const key = createPublicKey(manifest.publicKeyPem);
      signatureValid = cryptoVerify(null, Buffer.from(payloadJson, "utf8"), key, Buffer.from(manifest.signature, "base64"));
    } catch {
      signatureValid = false;
    }
    const trusted = fingerprint !== null && trustedKeyFingerprints.includes(fingerprint);
    checks.push({
      check: "signature",
      valid: signatureValid,
      fingerprint,
      trusted,
      trustClass: trusted ? "host-pinned" : "self-asserted",
    });
    observations.push({
      kind: "integrity-check",
      locator: "manifest",
      method: "ed25519-verify",
      summary: `Manifest: hash ${shaMatch ? "matches" : "does NOT match"}; signature ${signatureValid ? "valid" : "invalid"}; key ${trusted ? "trusted (host-pinned)" : "untrusted (self-supplied or unknown)"}.`,
      trustClass: trusted && signatureValid ? "host-pinned" : "untrusted-artifact",
      detail: { shaMatch, signatureValid, fingerprint, keyTrusted: trusted, attestation },
    });
  } else {
    checks.push({ check: "signature", valid: null, trusted: false, trustClass: "unsigned" });
    observations.push({
      kind: "integrity-check",
      locator: "manifest",
      method: "readonly-integrity",
      summary: `Unsigned manifest: hash ${shaMatch ? "matches" : "does NOT match"}; no signature to verify.`,
      trustClass: "untrusted-artifact",
      detail: { shaMatch, attestation: "unsigned" },
    });
  }

  observations.push({
    kind: "declared-metadata",
    locator: "manifest",
    method: "manifest-read",
    summary: "Adjacent manifest content is artifact-side declaration; it is reported, never trusted for behavior.",
    trustClass: "untrusted-artifact",
    detail: {
      artifactId: typeof manifest.artifactId === "string" ? manifest.artifactId.slice(0, 80) : null,
      signedAt: typeof manifest.signedAt === "string" ? manifest.signedAt.slice(0, 40) : null,
    },
  });

  return { observations, diagnostics: [], limitations };
}

export async function loadTrustedKeyFingerprints(
  scopeDir: string,
  keyPaths: string[],
): Promise<string[]> {
  const fingerprints: string[] = [];
  for (const keyPath of keyPaths) {
    const resolved = path.isAbsolute(keyPath) ? keyPath : path.resolve(scopeDir, keyPath);
    const pem = await fsp.readFile(resolved, "utf8");
    fingerprints.push(fingerprintOf(pem));
  }
  return fingerprints;
}
