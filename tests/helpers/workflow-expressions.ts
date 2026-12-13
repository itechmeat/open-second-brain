/**
 * The GitHub Actions expression language, as far as the workflows of
 * this repository use it, for the workflow harness
 * (`tests/helpers/workflow-harness.ts`).
 *
 * Literals (strings in single quotes with `''` as the escape, numbers,
 * `true`, `false`, `null`), context paths (`needs.plan.outputs.mode`,
 * `a['b']`), the operators `!`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `&&` and
 * `||` with the documented semantics (`&&` and `||` return an operand,
 * loose equality coerces mismatched types to numbers and compares
 * strings ignoring case), and the functions `always`, `cancelled`,
 * `success`, `failure`, `fromJSON`, `toJSON`, `contains`, `startsWith`,
 * `endsWith`, `format` and `join`.
 */

export type Value = string | number | boolean | null | Value[] | { [key: string]: Value };

/** The status functions of the place an expression is evaluated in. */
export interface Status {
  readonly cancelled: boolean;
  /** No earlier step failed (a step's `if`) or every needed job succeeded (a job's `if`). */
  readonly success: boolean;
  /** An earlier step failed or a needed job failed. */
  readonly failure: boolean;
}

export type Context = Readonly<Record<string, Value>>;

type Token =
  | { kind: "num"; value: number }
  | { kind: "str"; value: string }
  | { kind: "id"; value: string }
  | { kind: "op"; value: string };

const OPERATORS = ["==", "!=", "<=", ">=", "&&", "||", "<", ">", "!", "(", ")", "[", "]", ".", ","];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === "'") {
      let value = "";
      i += 1;
      for (;;) {
        if (i >= source.length) throw new Error(`unterminated string in ${source}`);
        if (source[i] === "'") {
          if (source[i + 1] === "'") {
            value += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        value += source[i];
        i += 1;
      }
      tokens.push({ kind: "str", value });
      continue;
    }
    const number = /^(?:0x[0-9a-f]+|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i.exec(source.slice(i));
    if (number !== null && (c !== "-" || tokens.length === 0 || tokens.at(-1)!.kind === "op")) {
      tokens.push({ kind: "num", value: Number(number[0]) });
      i += number[0].length;
      continue;
    }
    const identifier = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(source.slice(i));
    if (identifier !== null) {
      tokens.push({ kind: "id", value: identifier[0] });
      i += identifier[0].length;
      continue;
    }
    const op = OPERATORS.find((candidate) => source.startsWith(candidate, i));
    if (op === undefined) throw new Error(`unexpected '${c}' in ${source}`);
    tokens.push({ kind: "op", value: op });
    i += op.length;
  }
  return tokens;
}

type Node =
  | { type: "lit"; value: Value }
  | { type: "ctx"; name: string }
  | { type: "member"; object: Node; key: Node }
  | { type: "call"; name: string; args: Node[] }
  | { type: "not"; operand: Node }
  | { type: "binary"; op: string; left: Node; right: Node };

class Parser {
  private at = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    const node = this.or();
    if (this.at !== this.tokens.length) throw new Error("trailing tokens in expression");
    return node;
  }

  private peek(value?: string): boolean {
    const token = this.tokens[this.at];
    return (
      token !== undefined && token.kind === "op" && (value === undefined || token.value === value)
    );
  }

  private expect(value: string): void {
    if (!this.peek(value)) throw new Error(`expected '${value}'`);
    this.at += 1;
  }

  private or(): Node {
    let left = this.and();
    while (this.peek("||")) {
      this.at += 1;
      left = { type: "binary", op: "||", left, right: this.and() };
    }
    return left;
  }

  private and(): Node {
    let left = this.equality();
    while (this.peek("&&")) {
      this.at += 1;
      left = { type: "binary", op: "&&", left, right: this.equality() };
    }
    return left;
  }

  private equality(): Node {
    let left = this.comparison();
    while (this.peek("==") || this.peek("!=")) {
      const op = (this.tokens[this.at] as { value: string }).value;
      this.at += 1;
      left = { type: "binary", op, left, right: this.comparison() };
    }
    return left;
  }

  private comparison(): Node {
    let left = this.unary();
    while (this.peek("<") || this.peek(">") || this.peek("<=") || this.peek(">=")) {
      const op = (this.tokens[this.at] as { value: string }).value;
      this.at += 1;
      left = { type: "binary", op, left, right: this.unary() };
    }
    return left;
  }

  private unary(): Node {
    if (this.peek("!")) {
      this.at += 1;
      return { type: "not", operand: this.unary() };
    }
    return this.postfix();
  }

  private postfix(): Node {
    let node = this.primary();
    for (;;) {
      if (this.peek(".")) {
        this.at += 1;
        const token = this.tokens[this.at];
        if (token?.kind !== "id") throw new Error("expected a property name");
        this.at += 1;
        node = { type: "member", object: node, key: { type: "lit", value: token.value } };
      } else if (this.peek("[")) {
        this.at += 1;
        const key = this.or();
        this.expect("]");
        node = { type: "member", object: node, key };
      } else {
        return node;
      }
    }
  }

  private primary(): Node {
    const token = this.tokens[this.at];
    if (token === undefined) throw new Error("unexpected end of expression");
    this.at += 1;
    if (token.kind === "num" || token.kind === "str") return { type: "lit", value: token.value };
    if (token.kind === "op") {
      if (token.value !== "(") throw new Error(`unexpected '${token.value}'`);
      const inner = this.or();
      this.expect(")");
      return inner;
    }
    if (token.value === "true") return { type: "lit", value: true };
    if (token.value === "false") return { type: "lit", value: false };
    if (token.value === "null") return { type: "lit", value: null };
    if (this.peek("(")) {
      this.at += 1;
      const args: Node[] = [];
      if (!this.peek(")")) {
        args.push(this.or());
        while (this.peek(",")) {
          this.at += 1;
          args.push(this.or());
        }
      }
      this.expect(")");
      return { type: "call", name: token.value.toLowerCase(), args };
    }
    return { type: "ctx", name: token.value };
  }
}

export function truthy(value: Value): boolean {
  if (value === null || value === false || value === "") return false;
  if (typeof value === "number") return value !== 0 && !Number.isNaN(value);
  return true;
}

function toNumber(value: Value): number {
  if (value === null) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") return value;
  if (typeof value === "string") return value.trim() === "" ? 0 : Number(value);
  return Number.NaN;
}

function looseEquals(a: Value, b: Value): boolean {
  if (typeof a === "string" && typeof b === "string") return a.toLowerCase() === b.toLowerCase();
  if (typeof a === typeof b && (typeof a !== "object" || a === null || b === null)) return a === b;
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) return a === b;
  return toNumber(a) === toNumber(b);
}

/** The text a value becomes inside `${{ }}` in a string. */
export function stringify(value: Value): string {
  if (value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value, null, 2);
}

function member(object: Value, key: Value): Value {
  if (object === null || typeof object !== "object") return null;
  if (Array.isArray(object)) {
    const index = toNumber(key);
    return Number.isInteger(index) ? (object[index] ?? null) : null;
  }
  const name = stringify(key);
  if (name in object) return object[name] ?? null;
  const folded = Object.keys(object).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  return folded === undefined ? null : (object[folded] ?? null);
}

function call(name: string, args: Value[], status: Status): Value {
  switch (name) {
    case "always":
      return true;
    case "cancelled":
      return status.cancelled;
    case "success":
      return !status.cancelled && status.success;
    case "failure":
      return !status.cancelled && status.failure;
    case "fromjson":
      return JSON.parse(stringify(args[0] ?? null)) as Value;
    case "tojson":
      return JSON.stringify(args[0] ?? null, null, 2);
    case "contains": {
      const [haystack, needle] = [args[0] ?? null, args[1] ?? null];
      if (Array.isArray(haystack)) return haystack.some((item) => looseEquals(item, needle));
      return stringify(haystack).toLowerCase().includes(stringify(needle).toLowerCase());
    }
    case "startswith":
      return stringify(args[0] ?? null)
        .toLowerCase()
        .startsWith(stringify(args[1] ?? null).toLowerCase());
    case "endswith":
      return stringify(args[0] ?? null)
        .toLowerCase()
        .endsWith(stringify(args[1] ?? null).toLowerCase());
    case "format": {
      const [template, ...rest] = args;
      return stringify(template ?? null).replace(/\{(\d+)\}/g, (_, i: string) =>
        stringify(rest[Number(i)] ?? null),
      );
    }
    case "join": {
      const list = args[0] ?? null;
      const separator = args[1] === undefined ? "," : stringify(args[1]);
      return Array.isArray(list) ? list.map(stringify).join(separator) : stringify(list);
    }
    default:
      throw new Error(`unknown function ${name}`);
  }
}

function evaluateNode(node: Node, context: Context, status: Status): Value {
  switch (node.type) {
    case "lit":
      return node.value;
    case "ctx":
      return context[node.name] ?? null;
    case "member":
      return member(
        evaluateNode(node.object, context, status),
        evaluateNode(node.key, context, status),
      );
    case "call":
      return call(
        node.name,
        node.args.map((arg) => evaluateNode(arg, context, status)),
        status,
      );
    case "not":
      return !truthy(evaluateNode(node.operand, context, status));
    case "binary": {
      const left = evaluateNode(node.left, context, status);
      if (node.op === "&&") return truthy(left) ? evaluateNode(node.right, context, status) : left;
      if (node.op === "||") return truthy(left) ? left : evaluateNode(node.right, context, status);
      const right = evaluateNode(node.right, context, status);
      if (node.op === "==") return looseEquals(left, right);
      if (node.op === "!=") return !looseEquals(left, right);
      const [a, b] = [toNumber(left), toNumber(right)];
      if (node.op === "<") return a < b;
      if (node.op === ">") return a > b;
      if (node.op === "<=") return a <= b;
      return a >= b;
    }
  }
}

/** Every status function an expression calls. */
export function statusCalls(source: string): string[] {
  return tokenize(source)
    .filter(
      (token, i, all) =>
        token.kind === "id" &&
        all[i + 1]?.kind === "op" &&
        (all[i + 1] as { value: string }).value === "(",
    )
    .map((token) => (token as { value: string }).value.toLowerCase())
    .filter((name) => ["always", "cancelled", "success", "failure"].includes(name));
}

/** Evaluate one expression (without `${{ }}`). */
export function evaluate(source: string, context: Context, status: Status): Value {
  return evaluateNode(new Parser(tokenize(source)).parse(), context, status);
}

const WRAPPED = /^\s*\$\{\{([\s\S]*)\}\}\s*$/;

/**
 * Whether an `if:` holds. A condition that calls no status function is
 * evaluated as `success() && (<condition>)`, as GitHub does; an absent
 * condition is `success()`.
 */
export function condition(
  source: string | boolean | undefined,
  context: Context,
  status: Status,
): boolean {
  if (source === undefined) return !status.cancelled && status.success;
  if (typeof source === "boolean") return source && !status.cancelled && status.success;
  const inner = WRAPPED.exec(source)?.[1] ?? source;
  const expression = statusCalls(inner).length > 0 ? inner : `success() && (${inner})`;
  return truthy(evaluate(expression, context, status));
}

/** A string with every `${{ }}` replaced by its value; a whole-string expression keeps its type. */
export function interpolateValue(source: Value, context: Context, status: Status): Value {
  if (typeof source !== "string") return source;
  const whole = WRAPPED.exec(source);
  if (whole !== null && !whole[1]!.includes("}}")) return evaluate(whole[1]!, context, status);
  return interpolate(source, context, status);
}

export function interpolate(source: string, context: Context, status: Status): string {
  return source.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, inner: string) =>
    stringify(evaluate(inner, context, status)),
  );
}
