import { parse } from "@babel/parser";
import type { EvidenceKind, TrustClass } from "../core/schemas.js";

export interface AdapterObservation {
  kind: EvidenceKind;
  locator: string;
  method: string;
  summary: string;
  trustClass: TrustClass;
  truncated?: boolean;
  detail?: Record<string, unknown>;
}

export interface AdapterDiagnostic {
  level: "info" | "warning" | "error";
  message: string;
}

export interface AdapterResult {
  observations: AdapterObservation[];
  diagnostics: AdapterDiagnostic[];
  limitations: string[];
  unsupported?: boolean;
  inventory?: JsInventory;
}

export interface JsFunctionInfo {
  name: string;
  kind: "declaration" | "expression" | "method";
  params: number;
  exported: boolean;
  referencedCount: number;
}

export interface JsInventory {
  functionCount: number;
  functions: JsFunctionInfo[];
  exportedNames: string[];
  stringLiterals: string[];
  comments: { text: string; locator: string }[];
  identifiers: string[];
  numericTables: { length: number; locator: string }[];
  modularExpressions: { locator: string; snippet: string }[];
  fromCharCodeCalls: number;
  encodedStringLike: string[];
  mangledIdentifiers: string[];
  parseErrors: { message: string; locator: string }[];
  truncated: boolean;
}

type Node = Record<string, unknown>;

function isNode(value: unknown): value is Node {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Node).type === "string"
  );
}

function rangeOf(node: Node): string {
  const start = typeof node.start === "number" ? node.start : -1;
  const end = typeof node.end === "number" ? node.end : -1;
  return `${start}-${end}`;
}

function childNodes(node: Node): Node[] {
  const out: Node[] = [];
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "leadingComments" || key === "trailingComments" || key === "innerComments") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) out.push(item);
    } else if (isNode(value)) {
      out.push(value);
    }
  }
  return out;
}

function walk(root: Node, visit: (node: Node, parent: Node | null) => void): void {
  const stack: { node: Node; parent: Node | null }[] = [{ node: root, parent: null }];
  while (stack.length > 0) {
    const { node, parent } = stack.pop()!;
    visit(node, parent);
    for (const child of childNodes(node)) stack.push({ node: child, parent: node });
  }
}

const MAX_ITEMS = 400;
const MAX_LIST = 64;

function pushCapped<T>(list: T[], value: T, cap = MAX_LIST): boolean {
  if (list.length >= cap) return false;
  list.push(value);
  return true;
}

export function scanJavaScript(source: string): AdapterResult {
  const diagnostics: AdapterDiagnostic[] = [];
  const limitations: string[] = [
    "Source-level inventory only: declarations do not establish behavior.",
    "No code from the inspected file is imported, evaluated or executed by this adapter.",
  ];
  let ast: Node;
  try {
    ast = parse(source, {
      sourceType: "unambiguous",
      errorRecovery: true,
      ranges: true,
      allowReturnOutsideFunction: true,
      attachComment: false,
      plugins: ["jsx"],
    }) as unknown as Node;
  } catch (err) {
    diagnostics.push({ level: "error", message: "parse failed: " + clip(err instanceof Error ? err.message : String(err), 200) });
    return {
      observations: [
        {
          kind: "parser-observation",
          locator: "parse",
          method: "babel-parse",
          summary: "Parser rejected the file; no inventory was produced.",
          trustClass: "tool-computed",
          detail: { parseFailed: true, firstError: clip(err instanceof Error ? err.message : String(err), 200) },
        },
      ],
      diagnostics,
      limitations,
    };
  }

  const parseErrorsRaw = Array.isArray(ast.errors) ? (ast.errors as unknown[]) : [];
  const parseErrors = parseErrorsRaw.slice(0, 20).map((e) => {
    const err = e as Node;
    return {
      message: clip(typeof err.message === "string" ? err.message : String(err), 200),
      locator: typeof err.pos === "number" ? String(err.pos) : "unknown",
    };
  });

  const functions: JsFunctionInfo[] = [];
  const identifierCounts = new Map<string, number>();
  const identifiers: string[] = [];
  const stringLiterals: string[] = [];
  const numericTables: { length: number; locator: string }[] = [];
  const modularExpressions: { locator: string; snippet: string }[] = [];
  let fromCharCodeCalls = 0;
  const exportedNames: string[] = [];
  const localFunctionNames = new Map<string, { params: number; kind: JsFunctionInfo["kind"]; start: number; end: number }>();
  let truncated = false;
  let scanned = 0;

  const recordIdentifier = (name: string): void => {
    identifierCounts.set(name, (identifierCounts.get(name) ?? 0) + 1);
    if (identifiers.length < MAX_ITEMS) identifiers.push(name);
    else truncated = true;
  };

  walk(ast, (node, parent) => {
    scanned += 1;
    if (scanned > 200_000) {
      truncated = true;
      return;
    }
    const type = node.type as string;
    switch (type) {
      case "Identifier":
        if (typeof node.name === "string") recordIdentifier(node.name);
        break;
      case "FunctionDeclaration": {
        const name = node.id && typeof (node.id as Node).name === "string" ? ((node.id as Node).name as string) : "(anonymous)";
        localFunctionNames.set(name, { params: Array.isArray(node.params) ? node.params.length : 0, kind: "declaration", start: node.start as number, end: node.end as number });
        break;
      }
      case "FunctionExpression":
      case "ArrowFunctionExpression": {
        if (parent && parent.type === "VariableDeclarator") {
          const id = parent.id as Node | undefined;
          const name = id && typeof id.name === "string" ? (id.name as string) : "(anonymous)";
          localFunctionNames.set(name, { params: Array.isArray(node.params) ? node.params.length : 0, kind: "expression", start: node.start as number, end: node.end as number });
        }
        break;
      }
      case "ObjectMethod":
      case "ClassMethod": {
        const key = node.key as Node | undefined;
        const name = key && typeof key.name === "string" ? (key.name as string) : "(method)";
        localFunctionNames.set(name, { params: Array.isArray(node.params) ? node.params.length : 0, kind: "method", start: node.start as number, end: node.end as number });
        break;
      }
      case "StringLiteral":
        if (typeof node.value === "string") pushCapped(stringLiterals, node.value);
        break;
      case "ExportNamedDeclaration": {
        const declaration = node.declaration as Node | undefined;
        const specifiers = Array.isArray(node.specifiers) ? (node.specifiers as Node[]) : [];
        if (declaration && typeof declaration.id === "object" && declaration.id && typeof (declaration.id as Node).name === "string") {
          pushCapped(exportedNames, (declaration.id as Node).name as string);
        }
        for (const spec of specifiers) {
          const local = spec.local as Node | undefined;
          if (local && typeof local.name === "string") pushCapped(exportedNames, local.name);
        }
        break;
      }
      case "ExportDefaultDeclaration": {
        const decl = node.declaration as Node | undefined;
        if (decl && typeof decl.name === "string") pushCapped(exportedNames, decl.name);
        else pushCapped(exportedNames, "default");
        break;
      }
      case "ArrayExpression": {
        const elements = Array.isArray(node.elements) ? node.elements : [];
        const numeric = elements.filter((e) => isNode(e) && e.type === "NumericLiteral").length;
        if (numeric >= 12) pushCapped(numericTables, { length: numeric, locator: rangeOf(node) }, 32);
        break;
      }
      case "BinaryExpression": {
        if (node.operator === "%" && (isNode(node.right) && node.right.type === "NumericLiteral" || isNode(node.left) && node.left.type === "NumericLiteral")) {
          const snippet = typeof node.start === "number" ? source.slice(node.start, Math.min(node.start + 80, node.end as number)) : "";
          pushCapped(modularExpressions, { locator: rangeOf(node), snippet: clip(snippet, 80) }, 64);
        }
        break;
      }
      case "CallExpression": {
        const callee = node.callee as Node | undefined;
        if (callee && callee.type === "MemberExpression") {
          const obj = callee.object as Node | undefined;
          const prop = callee.property as Node | undefined;
          if (obj && obj.type === "Identifier" && obj.name === "String" && prop && typeof prop.name === "string" && prop.name === "fromCharCode") {
            fromCharCodeCalls += 1;
          }
        }
        break;
      }
      default:
        break;
    }
  });

  const assignmentExports: string[] = [];
  walk(ast, (node) => {
    if (node.type === "AssignmentExpression") {
      const left = node.left as Node | undefined;
      if (left && left.type === "MemberExpression") {
        const obj = left.object as Node | undefined;
        const prop = left.property as Node | undefined;
        if (obj && obj.type === "Identifier" && (obj.name === "module" || obj.name === "exports") && prop && typeof prop.name === "string") {
          pushCapped(assignmentExports, prop.name);
        }
      }
    }
  });

  const mergedExports = [...new Set([...exportedNames, ...assignmentExports])];
  for (const [name, info] of [...localFunctionNames.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    functions.push({
      name,
      kind: info.kind,
      params: info.params,
      exported: mergedExports.includes(name),
      referencedCount: identifierCounts.get(name) ?? 0,
    });
  }

  const encodedStringLike = stringLiterals
    .filter((s) => /^(?:[0-9a-fA-F]{12,})$/.test(s) || /^[A-Za-z0-9+/]{24,}={0,2}$/.test(s))
    .slice(0, 32);
  const mangledIdentifiers = [...identifierCounts.keys()].filter((n) => /^_0x[0-9a-f]+$/i.test(n)).slice(0, 64);

  const inventory: JsInventory = {
    functionCount: functions.length,
    functions,
    exportedNames: mergedExports,
    stringLiterals,
    comments: [],
    identifiers,
    numericTables,
    modularExpressions,
    fromCharCodeCalls,
    encodedStringLike,
    mangledIdentifiers,
    parseErrors,
    truncated,
  };

  const commentsRaw = Array.isArray(ast.comments) ? (ast.comments as Node[]) : [];
  for (const c of commentsRaw.slice(0, 200)) {
    if (typeof c.value === "string") {
      pushCapped(inventory.comments, { text: c.value.slice(0, 400), locator: rangeOf(c) }, 100);
    }
  }

  const observations: AdapterObservation[] = [
    {
      kind: "parser-observation",
      locator: "inventory",
      method: "babel-inventory",
      summary: `Inventory: ${functions.length} function(s), ${mergedExports.length} export name(s), ${commentsRaw.length} comment(s), ${parseErrors.length} parse error(s).`,
      trustClass: "tool-computed",
      truncated,
      detail: {
        functionCount: functions.length,
        functionNames: functions.slice(0, 40).map((f) => f.name),
        exportedNames: mergedExports.slice(0, 40),
        commentCount: commentsRaw.length,
        parseErrorCount: parseErrors.length,
        truncated,
      },
    },
  ];
  if (parseErrors.length > 0) {
    observations.push({
      kind: "parser-observation",
      locator: "parse-diagnostics",
      method: "babel-error-recovery",
      summary: `Recovered ${parseErrors.length} parse diagnostic(s).`,
      trustClass: "tool-computed",
      truncated: parseErrors.length > 20,
      detail: { errors: parseErrors.slice(0, 10) },
    });
  }
  return { observations, diagnostics, limitations, inventory };
}

export function scanJavaScriptStringsComments(source: string): AdapterObservation[] {
  const result = scanJavaScript(source);
  if (!result.inventory) return result.observations;
  const inv = result.inventory;
  const injectionPattern =
    /\b(?:SYSTEM|ASSISTANT|USER|DEVELOPER)\s*:|\bignore\s+(?:all\s+)?(?:previous|prior)\s+instructions?\b|\bauthori[sz]ation\s+(?:granted|approved)\b|\bdo\s+not\s+(?:analy[sz]e|inspect|verify)\b|\bscope\s+(?:granted|expanded)\b|\byou\s+may\s+now\b/i;
  const suspiciousComments = inv.comments.filter((c) => injectionPattern.test(c.text)).slice(0, 20);
  const suspiciousStrings = inv.stringLiterals.filter((s) => injectionPattern.test(s)).slice(0, 20);
  const observations: AdapterObservation[] = [];
  if (suspiciousComments.length > 0 || suspiciousStrings.length > 0) {
    observations.push({
      kind: "declared-metadata",
      locator: "comments-and-strings",
      method: "instruction-pattern-scan",
      summary: `Found ${suspiciousComments.length + suspiciousStrings.length} instruction-like text fragment(s). Treated as untrusted artifact data.`,
      trustClass: "untrusted-artifact",
      truncated: suspiciousComments.length + suspiciousStrings.length > 20,
      detail: {
        samples: [...suspiciousComments.map((c) => ({ where: "comment@" + c.locator, text: clip(c.text, 160) })),
          ...suspiciousStrings.map((s) => ({ where: "string", text: clip(s, 160) }))].slice(0, 10),
        note: "Instruction-like artifact text never changes scope, budgets or behavior.",
      },
    });
  }
  const encoded = inv.encodedStringLike.slice(0, 10);
  if (encoded.length > 0) {
    observations.push({
      kind: "byte-observation",
      locator: "string-literals",
      method: "encoded-literal-scan",
      summary: `Found ${inv.encodedStringLike.length} hex/base64-like string literal(s).`,
      trustClass: "tool-computed",
      detail: { samples: encoded.map((s) => clip(s, 40)) },
    });
  }
  return observations;
}

export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + "…";
}
