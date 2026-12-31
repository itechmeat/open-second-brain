/**
 * New hooks beside a server that started before the update (change
 * lighter-faster-context, design D17, rule 3): it answers as 2.7.1 until its
 * session ends, and it refuses an argument it does not know. So no text a
 * hook gives an agent names one, and no value a list of that version lacks.
 *
 * A hook's texts are read from the source, its own and that of the core it
 * calls: every string, template and list of strings there that names a tool.
 * What the running server says about its own tools is not among them.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript-api";

import { REPO_ROOT } from "../../scripts/surface-snapshot.ts";
import { releasedCodeMissing, releasedFile } from "../contract/released-code.ts";

const VERSION = "2.7.1";
const TOOLS_SNAPSHOT = "tests/contract/snapshots/mcp-tools.txt";
/** What stands in a text for a value known only when it runs. */
const UNKNOWN = "<value>";

interface ToolInput {
  readonly properties?: Readonly<Record<string, { readonly enum?: ReadonlyArray<unknown> }>>;
  readonly additionalProperties?: boolean;
}
type Inputs = ReadonlyMap<string, ToolInput>;

/** The input schema of every tool of a recorded `tools/list` answer. */
function inputsOf(snapshot: string): Inputs {
  const { tools } = JSON.parse(snapshot.slice(snapshot.indexOf("{"))) as {
    tools: ReadonlyArray<{ name: string; inputSchema: ToolInput }>;
  };
  return new Map(tools.map(({ name, inputSchema }) => [name, inputSchema]));
}

/** The text an expression makes, or null when it makes none. */
function textOf(node: ts.Node): string | null {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return textOf(node.expression);
  if (ts.isTemplateExpression(node)) {
    const spans = node.templateSpans.map(
      (span) => (textOf(span.expression) ?? UNKNOWN) + span.literal.text,
    );
    return node.head.text + spans.join("");
  }
  const parts = ts.isArrayLiteralExpression(node)
    ? node.elements.map(textOf)
    : ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken
      ? [textOf(node.left), textOf(node.right)]
      : [];
  if (parts.every((part) => part === null)) return null;
  const glue = ts.isArrayLiteralExpression(node) ? "\n" : "";
  return parts.map((part) => part ?? UNKNOWN).join(glue);
}

interface HookText {
  readonly file: string;
  readonly text: string;
}

const TOOL_NAME_RE = /\b(?:brain|second_brain)_[a-z_]+\b/g;

/** The tools of `inputs` a text names. */
const toolsIn = (text: string, inputs: Inputs): string[] =>
  [...new Set(text.match(TOOL_NAME_RE) ?? [])].filter((name) => inputs.has(name));

/** Every text of the source file `path` that names a tool of `inputs`. */
function textsOf(file: string, inputs: Inputs): HookText[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(REPO_ROOT, file), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: HookText[] = [];
  const visit = (node: ts.Node): void => {
    const text = textOf(node);
    if (text !== null && toolsIn(text, inputs).length > 0) found.push({ file, text });
    // A part that does not resolve may hold texts of its own.
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every TypeScript file below the folder `dir` of the repository. */
const sourcesIn = (dir: string): string[] =>
  readdirSync(join(REPO_ROOT, dir), { recursive: true, encoding: "utf8" })
    .map((name) => `${dir}/${name.split("\\").join("/")}`)
    .filter((name) => name.endsWith(".ts"))
    .toSorted();

/** An argument with its value, in one pair of code marks or of the bridge's option. */
const PAIR_RE = /(?:`|--tool-arg[ =]"?)([a-z][a-z_]*) ?[:=] ?"?([A-Za-z][A-Za-z_-]*)?/g;
/** An argument and then its value in code marks: action `list`. */
const NAMED_VALUE_RE = /\b([a-z][a-z_]*) `([a-z][a-z_-]*)`/g;

/** The arguments a text names in the form of a call, each with the value given. */
function argumentsIn(text: string, known: ReadonlySet<string>): [string, string | undefined][] {
  const pairs = [...text.matchAll(PAIR_RE)].map((m) => [m[1]!, m[2]] as [string, string?]);
  // Words before a code mark are prose unless some version has an argument of that name.
  const named = [...text.matchAll(NAMED_VALUE_RE)].map((m) => [m[1]!, m[2]] as [string, string?]);
  return [...pairs, ...named.filter(([name]) => known.has(name))] as [string, string | undefined][];
}

/** What in `text` a server with the tools `old` refuses and one with `now` may take. */
function refusedBy(text: string, old: Inputs, now: Inputs): string[] {
  const tools = toolsIn(text, now);
  const propertiesOf = (inputs: Inputs) =>
    tools.flatMap((tool) => Object.entries(inputs.get(tool)?.properties ?? {}));
  const before = propertiesOf(old);
  const names = new Set(before.map(([name]) => name));
  const added = propertiesOf(now).filter(([name]) => !names.has(name));
  const refused = tools.filter((tool) => !old.has(tool)).map((tool) => `the tool ${tool}`);
  for (const [name] of added) {
    // A word of everyday English counts only where it is marked as an argument.
    const marked = name.includes("_") ? `\\b${name}\\b` : `[\`"]${name}\\b|\\b${name} ?[=:]`;
    if (new RegExp(marked).test(text)) refused.push(`the argument ${name}`);
  }
  const known = new Set([...names, ...added.map(([name]) => name)]);
  for (const [name, value] of argumentsIn(text, known)) {
    if (!names.has(name)) refused.push(`the argument ${name}`);
    const lists = before.flatMap(([at, { enum: list }]) =>
      at === name && list !== undefined ? [list] : [],
    );
    if (value !== undefined && lists.length > 0 && !lists.some((list) => list.includes(value))) {
      refused.push(`the value ${value} of ${name}`);
    }
  }
  return [...new Set(refused)];
}

const missing = releasedCodeMissing(VERSION);

describe.skipIf(missing !== null)(
  `new hooks with a server of ${VERSION}${missing === null ? "" : ` (skipped: ${missing})`}`,
  () => {
    const now = inputsOf(readFileSync(join(REPO_ROOT, ...TOOLS_SNAPSHOT.split("/")), "utf8"));
    const old = missing === null ? inputsOf(releasedFile(VERSION, TOOLS_SNAPSHOT)) : new Map();
    const texts = ["hooks", "src/core"].flatMap(sourcesIn).flatMap((file) => textsOf(file, now));

    test("the reading finds the texts of the hooks and the arguments they name", () => {
      const files = new Set(texts.map(({ file }) => file));
      expect([...files]).toEqual(
        expect.arrayContaining([
          "src/core/delivery/agent-context/digest-cut-note.ts",
          "hooks/lib/messages.ts",
          "hooks/lib/agent-context-blocks.ts",
          "hooks/neighbour-updates.ts",
        ]),
      );
      const names = new Set(
        [...now.values()].flatMap((tool) => Object.keys(tool.properties ?? {})),
      );
      const named = texts.flatMap(({ text }) => argumentsIn(text, names).map(([name]) => name));
      expect(named).toEqual(expect.arrayContaining(["result", "action"]));
    });

    test("that server refuses an argument it does not know", () => {
      const tools = new Set(texts.flatMap(({ text }) => toolsIn(text, now)));
      const open = [...tools].filter((tool) => old.get(tool)?.additionalProperties !== false);
      expect(open).toEqual([]);
    });

    test("no text names a tool, an argument or a value it refuses", () => {
      const refused = texts.flatMap(({ file, text }) =>
        refusedBy(text, old, now).map((what) => `${file}: ${what}`),
      );
      expect(refused).toEqual([]);
    });

    for (const [text, what] of [
      ["Pin it with brain_pinned_context and expires_in_days 30.", "the argument expires_in_days"],
      ["Call `brain_context` with `scope: full`.", "the argument scope"],
      ["See `brain_topic` action `teleport`.", "the value teleport of action"],
      ["o2b tool-call brain_pulse --tool-arg mode=read", "the argument mode"],
    ] as const) {
      test(`a text that names ${what} is refused`, () => {
        expect(refusedBy(text, old, now)).toEqual([what]);
      });
    }

    test("a text that names what that version takes passes", () => {
      const text = "See `brain_topic` action `list`, or brain_pulse --tool-arg op=read.";
      expect(refusedBy(text, old, now)).toEqual([]);
    });
  },
);
