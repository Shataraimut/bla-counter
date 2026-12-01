import type { AdapterObservation, AdapterResult } from "./javascript.js";

export async function scanSqlite(filePath: string, limits: { maxObjects: number }): Promise<AdapterResult> {
  const limitations = [
    "Fixed read-only sqlite_master inventory only; no arbitrary SQL, no extensions, no user functions.",
    "sqlite_master text is artifact-declared view of the schema, not verified behavior.",
  ];
  let DatabaseSync: unknown;
  try {
    const mod = (await import("node:sqlite")) as { DatabaseSync: new (p: string, o?: Record<string, unknown>) => unknown };
    DatabaseSync = mod.DatabaseSync;
  } catch {
    return {
      observations: [],
      diagnostics: [{ level: "error", message: "node:sqlite is unavailable on this runtime" }],
      limitations,
      unsupported: true,
    };
  }
  if (!DatabaseSync) {
    return { observations: [], diagnostics: [{ level: "error", message: "node:sqlite did not load" }], limitations, unsupported: true };
  }

  let db: {
    prepare: (sql: string) => { all: () => unknown[] };
    close: () => void;
  } | null = null;
  try {
    const Ctor = DatabaseSync as new (p: string, o?: Record<string, unknown>) => {
      prepare: (sql: string) => { all: () => unknown[] };
      close: () => void;
    };
    db = new Ctor(filePath, { readOnly: true });
    const rows = db
      .prepare("SELECT type, name FROM sqlite_master ORDER BY type, name LIMIT " + String(limits.maxObjects))
      .all();
    const objects = rows
      .map((r) => {
        const row = r as { type?: unknown; name?: unknown };
        return { type: String(row.type ?? "?"), name: String(row.name ?? "?") };
      })
      .slice(0, limits.maxObjects);
    const observations: AdapterObservation[] = [
      {
        kind: "parser-observation",
        locator: "sqlite_master",
        method: "sqlite-master-readonly",
        summary: `SQLite schema inventory: ${objects.length} object(s).`,
        trustClass: "tool-computed",
        truncated: rows.length >= limits.maxObjects,
        detail: { objects: objects.slice(0, 60) },
      },
    ];
    return { observations, diagnostics: [], limitations };
  } catch (err) {
    return {
      observations: [
        {
          kind: "parser-observation",
          locator: "sqlite_master",
          method: "sqlite-master-readonly",
          summary: "SQLite open/schema read failed; the file may be malformed.",
          trustClass: "tool-computed",
          detail: { parseFailed: true, error: (err instanceof Error ? err.message : String(err)).slice(0, 160) },
        },
      ],
      diagnostics: [{ level: "error", message: "sqlite schema read failed" }],
      limitations,
    };
  } finally {
    try {
      db?.close();
    } catch {
      /* already closed */
    }
  }
}
