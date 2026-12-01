import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { BlcError } from "./errors.js";

export interface CursorPayload {
  sessionId: string;
  queryHash: string;
  page: number;
  snapshot: string;
}

function b64url(data: Buffer): string {
  return data.toString("base64url");
}

export function encodeCursor(key: Buffer, payload: CursorPayload): string {
  const body = b64url(Buffer.from(JSON.stringify(payload), "utf8"));
  const mac = createHmac("sha256", key).update(body).digest();
  return body + "." + b64url(mac);
}

export function decodeCursor(key: Buffer, cursor: string): CursorPayload {
  if (typeof cursor !== "string" || cursor.length > 2048 || !cursor.includes(".")) {
    throw new BlcError("INVALID_CURSOR", "cursor is malformed");
  }
  const [body, macPart] = cursor.split(".", 2) as [string, string];
  const expected = createHmac("sha256", key).update(body).digest();
  let given: Buffer;
  try {
    given = Buffer.from(macPart, "base64url");
  } catch {
    throw new BlcError("INVALID_CURSOR", "cursor is malformed");
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new BlcError("INVALID_CURSOR", "cursor authentication failed");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw new BlcError("INVALID_CURSOR", "cursor payload is malformed");
  }
  const p = payload as Partial<CursorPayload>;
  if (
    typeof p.sessionId !== "string" ||
    typeof p.queryHash !== "string" ||
    typeof p.page !== "number" ||
    !Number.isInteger(p.page) ||
    p.page < 0 ||
    typeof p.snapshot !== "string"
  ) {
    throw new BlcError("INVALID_CURSOR", "cursor payload is malformed");
  }
  return p as CursorPayload;
}

export function queryHashOf(...parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 16);
}
