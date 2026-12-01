export class UnsupportedExpression extends Error {}

type Token =
  | { kind: "num"; value: number }
  | { kind: "ident"; value: string }
  | { kind: "op"; value: string }
  | { kind: "eof" };

const OPERATORS = ["===", "!==", "==", "!=", ">>>", "<<", ">>", "<=", ">=", "<", ">", "+", "-", "*", "%", "&", "|", "^", "~", "!", "(", ")"];

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      if (ch === "0" && (text[i + 1] === "x" || text[i + 1] === "X")) {
        j = i + 2;
        while (j < text.length && /[0-9a-fA-F]/.test(text[j]!)) j += 1;
        const value = Number.parseInt(text.slice(i + 2, j), 16);
        if (!Number.isFinite(value)) throw new UnsupportedExpression("bad hex literal");
        tokens.push({ kind: "num", value });
        i = j;
        continue;
      }
      while (j < text.length && /[0-9]/.test(text[j]!)) j += 1;
      tokens.push({ kind: "num", value: Number.parseInt(text.slice(i, j), 10) });
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_$]/.test(text[j]!)) j += 1;
      if (j === i + 1 && /[A-Za-z_$]/.test(text.slice(i, j))) {
        tokens.push({ kind: "ident", value: text.slice(i, j) });
        i = j;
        continue;
      }
      throw new UnsupportedExpression("multi-character identifiers are not supported");
    }
    const op = OPERATORS.find((o) => text.startsWith(o, i));
    if (!op) throw new UnsupportedExpression(`unsupported character '${ch}'`);
    tokens.push({ kind: "op", value: op });
    i += op.length;
  }
  tokens.push({ kind: "eof" });
  return tokens;
}

type Value = { t: "int"; v: number } | { t: "bool"; v: boolean };

const toInt32 = (v: number): number => v | 0;

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos]!;
  }

  private eatOp(op: string): boolean {
    const t = this.peek();
    if (t.kind === "op" && t.value === op) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  parseFull(): Expr {
    const expr = this.parseEquality();
    if (this.peek().kind !== "eof") throw new UnsupportedExpression("trailing tokens");
    return expr;
  }

  private parseEquality(): Expr {
    let left = this.parseBitOr();
    for (;;) {
      const t = this.peek();
      if (t.kind === "op" && ["===", "!==", "==", "!="].includes(t.value)) {
        this.pos += 1;
        const right = this.parseBitOr();
        left = { kind: "bin", op: t.value, left, right };
      } else return left;
    }
  }

  private parseBitOr(): Expr {
    let left = this.parseBitXor();
    while (this.eatOp("|")) left = { kind: "bin", op: "|", left, right: this.parseBitXor() };
    return left;
  }

  private parseBitXor(): Expr {
    let left = this.parseBitAnd();
    while (this.eatOp("^")) left = { kind: "bin", op: "^", left, right: this.parseBitAnd() };
    return left;
  }

  private parseBitAnd(): Expr {
    let left = this.parseShift();
    while (this.eatOp("&")) left = { kind: "bin", op: "&", left, right: this.parseShift() };
    return left;
  }

  private parseShift(): Expr {
    let left = this.parseAdditive();
    for (;;) {
      const t = this.peek();
      if (t.kind === "op" && ["<<", ">>", ">>>"].includes(t.value)) {
        this.pos += 1;
        left = { kind: "bin", op: t.value, left, right: this.parseAdditive() };
      } else return left;
    }
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    for (;;) {
      const t = this.peek();
      if (t.kind === "op" && (t.value === "+" || t.value === "-")) {
        this.pos += 1;
        left = { kind: "bin", op: t.value, left, right: this.parseMultiplicative() };
      } else return left;
    }
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary();
    for (;;) {
      const t = this.peek();
      if (t.kind === "op" && (t.value === "*" || t.value === "%")) {
        this.pos += 1;
        left = { kind: "bin", op: t.value, left, right: this.parseUnary() };
      } else return left;
    }
  }

  private parseUnary(): Expr {
    const t = this.peek();
    if (t.kind === "op" && (t.value === "-" || t.value === "~" || t.value === "!")) {
      this.pos += 1;
      return { kind: "unary", op: t.value, operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    const t = this.peek();
    if (t.kind === "num") {
      this.pos += 1;
      return { kind: "num", value: t.value };
    }
    if (t.kind === "ident") {
      this.pos += 1;
      return { kind: "var", name: t.value };
    }
    if (t.kind === "op" && t.value === "(") {
      this.pos += 1;
      const inner = this.parseEquality();
      if (!this.eatOp(")")) throw new UnsupportedExpression("missing closing parenthesis");
      return inner;
    }
    throw new UnsupportedExpression("unexpected token");
  }
}

type Expr =
  | { kind: "num"; value: number }
  | { kind: "var"; name: string }
  | { kind: "unary"; op: string; operand: Expr }
  | { kind: "bin"; op: string; left: Expr; right: Expr };

export interface Point {
  [name: string]: number;
}

export const DEFAULT_DOMAIN_GRID: number[] = [
  -2147483648, -2147483647, -65536, -256, -2, -1, 0, 1, 2, 3, 7, 31, 127, 255, 256, 65535, 65536, 2147483646, 2147483647,
];

export function variablesOf(expr: Expr): string[] {
  const names = new Set<string>();
  const visit = (e: Expr): void => {
    switch (e.kind) {
      case "var":
        names.add(e.name);
        return;
      case "unary":
        visit(e.operand);
        return;
      case "bin":
        visit(e.left);
        visit(e.right);
        return;
      default:
        return;
    }
  };
  visit(expr);
  return [...names].sort();
}

export function parseExpression(text: string): Expr {
  if (text.length > 200) throw new UnsupportedExpression("expression is too long");
  return new Parser(tokenize(text)).parseFull();
}

function requiresInt(v: Value): number {
  if (v.t !== "int") throw new UnsupportedExpression("boolean used where integer expected");
  return v.v;
}

export function evaluate(expr: Expr, point: Point): Value {
  switch (expr.kind) {
    case "num":
      return { t: "int", v: toInt32(expr.value) };
    case "var": {
      const value = point[expr.name];
      if (value === undefined) throw new UnsupportedExpression(`unbound variable ${expr.name}`);
      return { t: "int", v: toInt32(value) };
    }
    case "unary": {
      const operand = evaluate(expr.operand, point);
      if (expr.op === "!") {
        if (operand.t === "int") return { t: "bool", v: operand.v === 0 };
        return { t: "bool", v: !operand.v };
      }
      const v = requiresInt(operand);
      if (expr.op === "-") return { t: "int", v: toInt32(-v) };
      return { t: "int", v: toInt32(~v) };
    }
    case "bin": {
      const left = evaluate(expr.left, point);
      const right = evaluate(expr.right, point);
      switch (expr.op) {
        case "===":
        case "!==":
        case "==":
        case "!=": {
          if (left.t !== right.t) throw new UnsupportedExpression("cross-type comparison");
          const equal = left.t === "int" ? left.v === (right as { t: "int"; v: number }).v : left.v === (right as { t: "bool"; v: boolean }).v;
          const result = expr.op === "===" || expr.op === "==" ? equal : !equal;
          return { t: "bool", v: result };
        }
        default: {
          const a = requiresInt(left);
          const b = requiresInt(right);
          switch (expr.op) {
            case "+":
              return { t: "int", v: toInt32(a + b) };
            case "-":
              return { t: "int", v: toInt32(a - b) };
            case "*":
              return { t: "int", v: Math.imul(a, b) | 0 };
            case "%":
              if (b === 0) throw new UnsupportedExpression("modulo by zero");
              return { t: "int", v: toInt32(a % b) };
            case "&":
              return { t: "int", v: (a & b) | 0 };
            case "|":
              return { t: "int", v: (a | b) | 0 };
            case "^":
              return { t: "int", v: (a ^ b) | 0 };
            case "<<":
              return { t: "int", v: (a << (b & 31)) | 0 };
            case ">>":
              return { t: "int", v: (a >> (b & 31)) | 0 };
            case ">>>":
              return { t: "int", v: (a >>> (b & 31)) | 0 };
            default:
              throw new UnsupportedExpression(`unsupported operator ${expr.op}`);
          }
        }
      }
    }
  }
}

export interface ProofResult {
  status: "proved" | "refuted" | "unknown";
  domainSize: number;
  counterexample?: { point: Point; left: Value; right: Value };
  reason?: string;
}

export function proveIdentity(leftText: string, rightText: string, grid: number[] = DEFAULT_DOMAIN_GRID): ProofResult {
  let leftExpr: Expr;
  let rightExpr: Expr;
  try {
    leftExpr = parseExpression(leftText);
    rightExpr = parseExpression(rightText);
  } catch (err) {
    return { status: "unknown", domainSize: 0, reason: err instanceof Error ? err.message : String(err) };
  }
  const vars = [...new Set([...variablesOf(leftExpr), ...variablesOf(rightExpr)])].sort();
  if (vars.length > 2) {
    return { status: "unknown", domainSize: 0, reason: "more than two variables: domain enumeration is not bounded" };
  }
  const domainSize = Math.pow(grid.length, vars.length);
  if (domainSize > 10_000) {
    return { status: "unknown", domainSize, reason: "domain too large to enumerate" };
  }

  const points: Point[] = [];
  if (vars.length === 0) {
    points.push({});
  } else if (vars.length === 1) {
    for (const a of grid) points.push({ [vars[0]!]: a });
  } else {
    for (const a of grid) for (const b of grid) points.push({ [vars[0]!]: a, [vars[1]!]: b });
  }

  for (const point of points) {
    let left: Value;
    let right: Value;
    try {
      left = evaluate(leftExpr, point);
      right = evaluate(rightExpr, point);
    } catch (err) {
      return { status: "unknown", domainSize, reason: err instanceof Error ? err.message : String(err) };
    }
    const equal = left.t === right.t && left.v === right.v;
    if (!equal) {
      return { status: "refuted", domainSize, counterexample: { point, left, right } };
    }
  }
  return { status: "proved", domainSize };
}
