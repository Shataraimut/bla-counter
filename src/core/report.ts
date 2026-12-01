import type { Envelope, EnvelopeStatus, EvidenceRecord, Usage } from "./schemas.js";
import { EMPTY_USAGE } from "./schemas.js";
import type { Session } from "./sessions.js";
import { decodeCursor, encodeCursor } from "./cursor.js";
import { BlcError } from "./errors.js";

export function makeEnvelope<T>(args: {
  status: EnvelopeStatus;
  data: T | null;
  usage: Usage;
  warnings?: string[];
  errorCode?: Envelope<T>["errorCode"];
  nextCursor?: string | null;
}): Envelope<T> {
  return {
    schemaVersion: "1.0",
    status: args.status,
    data: args.data,
    warnings: args.warnings ?? [],
    usage: args.usage,
    ...(args.errorCode ? { errorCode: args.errorCode } : {}),
    ...(args.nextCursor !== undefined ? { nextCursor: args.nextCursor } : {}),
  };
}

export function errorEnvelope(err: unknown, usage: Usage = EMPTY_USAGE, warnings: string[] = []): Envelope<never> {
  if (err instanceof BlcError) {
    const refused = err.code === "OUT_OF_SCOPE" || err.code === "SANDBOX_UNAVAILABLE" || err.code === "TEST_NOT_APPROVED" || err.code === "TARGET_CHANGED";
    return makeEnvelope<never>({
      status: refused ? "refused" : "error",
      data: null,
      usage,
      warnings: [...warnings, err.message],
      errorCode: err.code,
    });
  }
  const message = err instanceof Error ? err.message : String(err);
  return makeEnvelope<never>({
    status: "error",
    data: null,
    usage,
    warnings: [...warnings, `internal error: ${message}`],
  });
}

export function fitEnvelope<T>(env: Envelope<T>, maxBytes: number): Envelope<T> {
  const sizeOf = (e: Envelope<unknown>): number => Buffer.byteLength(JSON.stringify(e), "utf8");
  const clone = structuredClone(env) as Envelope<T> & {
    data: { items?: Record<string, unknown>[] } | null;
  };
  const warnings = clone.warnings;
  let droppedDetail = false;

  const stripDetails = (): void => {
    const items = clone.data?.items;
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (item && typeof item === "object" && "detail" in item) {
        delete item.detail;
        droppedDetail = true;
      }
    }
  };

  if (sizeOf(clone) <= maxBytes) {
    clone.usage = { ...clone.usage, outputBytes: sizeOf(clone) };
    return clone;
  }

  stripDetails();
  let removedItems = 0;
  while (sizeOf(clone) > maxBytes) {
    const items = clone.data?.items;
    if (!Array.isArray(items) || items.length <= 1) break;
    const keep = Math.ceil(items.length / 2);
    removedItems += items.length - keep;
    items.length = keep;
  }

  if (sizeOf(clone) > maxBytes && Array.isArray(clone.data?.items)) {
    clone.data!.items = clone.data!.items.map((item) => {
      const record = item ?? {};
      return {
        id: record.id,
        kind: record.kind,
        locator: record.locator,
        summary: typeof record.summary === "string" ? record.summary.slice(0, 160) : undefined,
      };
    });
    removedItems = 0;
  }

  const hadData = env.data !== null;
  if (sizeOf(clone) > maxBytes) {
    clone.data = null;
    warnings.push("Response payload was dropped whole because it could not fit the response budget.");
  }
  if (hadData && clone.data === null) clone.status = clone.status === "ok" ? "partial" : clone.status;
  if (removedItems > 0 && clone.status === "ok") clone.status = "partial";

  if (droppedDetail) warnings.push("Detail fields were removed to fit the response budget.");
  if (removedItems > 0) warnings.push(`Page was shortened by ${removedItems} item(s) to fit the response budget; re-request with a cursor.`);

  clone.usage = { ...clone.usage, outputBytes: sizeOf(clone) };
  return clone as Envelope<T>;
}

export interface EvidencePageSlice {
  items: EvidenceRecord[];
  nextCursor: string | null;
  pageIndex: number;
  snapshot: string;
  total: number;
}

export function evidencePage(
  session: Session,
  queryHash: string,
  cursor: string | undefined,
  pageSize: number,
): EvidencePageSlice {
  const snapshot = session.ledger.snapshotHash();
  let pageIndex = 0;
  if (cursor !== undefined && cursor !== null && cursor !== "") {
    const payload = decodeCursor(session.secret, cursor);
    if (payload.sessionId !== session.id) {
      throw new BlcError("INVALID_CURSOR", "cursor belongs to another session");
    }
    if (payload.queryHash !== queryHash) {
      throw new BlcError("INVALID_CURSOR", "cursor was issued for a different query");
    }
    if (payload.snapshot !== snapshot) {
      throw new BlcError("INVALID_CURSOR", "evidence set changed since the cursor was issued; restart pagination");
    }
    pageIndex = payload.page;
  }
  const offset = pageIndex * pageSize;
  const total = session.ledger.count;
  if (offset >= total && total > 0) {
    throw new BlcError("INVALID_CURSOR", "cursor points past the end of the evidence set");
  }
  const items = session.ledger.list(offset, pageSize);
  const hasMore = offset + items.length < total;
  const nextCursor = hasMore
    ? encodeCursor(session.secret, {
        sessionId: session.id,
        queryHash,
        page: pageIndex + 1,
        snapshot,
      })
    : null;
  return { items, nextCursor, pageIndex, snapshot, total };
}
