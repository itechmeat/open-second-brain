/**
 * Reads the JUnit XML that `bun test --reporter=junit` writes, one report
 * per runner invocation, into per-file outcomes.
 *
 * Bun nests a `testsuite` per test file directly under `testsuites`, with
 * `describe` blocks as nested `testsuite` elements, and gives every
 * `testcase` its `file`. A file that failed to load leaves no report at
 * all, so a missing or unreadable report never proves a pass, a failure
 * or an omission: it makes the evidence incomplete.
 */

/** One failed test of a file: its identity and the kind of its failure. */
export interface FailedTest {
  /** The describe path and the test name, joined by " > ". */
  readonly id: string;
  /** The failure type bun reports (`AssertionError`, `Error`, ...), or `error`. */
  readonly kind: string;
}

/** What one report says about one test file. */
export interface FileOutcome {
  readonly file: string;
  readonly tests: number;
  readonly failed: ReadonlyArray<FailedTest>;
}

/** What one report says, or why it says nothing that can be trusted. */
export type ReportReading =
  | { readonly ok: true; readonly files: ReadonlyArray<FileOutcome> }
  | { readonly ok: false; readonly problem: string };

interface Element {
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: Element[];
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, body: string) => {
    if (body.startsWith("#x")) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    return ENTITIES[body] ?? whole;
  });
}

const TAG = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const ATTRIBUTE = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** A small strict parser for the element structure of a report; text content is ignored. */
function parseXml(text: string): Element {
  const root: Element = { name: "#document", attributes: new Map(), children: [] };
  const stack: Element[] = [root];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf("<", at);
    if (open < 0) break;
    if (text.startsWith("<?", open)) {
      const end = text.indexOf("?>", open);
      if (end < 0) throw new Error("unterminated declaration");
      at = end + 2;
      continue;
    }
    if (text.startsWith("<!--", open)) {
      const end = text.indexOf("-->", open);
      if (end < 0) throw new Error("unterminated comment");
      at = end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", open)) {
      const end = text.indexOf("]]>", open);
      if (end < 0) throw new Error("unterminated character data");
      at = end + 3;
      continue;
    }
    TAG.lastIndex = open;
    const match = TAG.exec(text);
    if (match === null) throw new Error(`malformed tag at offset ${open}`);
    at = TAG.lastIndex;
    const [, closing, name, rawAttributes, selfClosing] = match;
    if (closing === "/") {
      const top = stack.pop();
      if (top === undefined || top.name !== name || stack.length === 0) {
        throw new Error(`unbalanced closing tag ${name}`);
      }
      continue;
    }
    const attributes = new Map<string, string>();
    for (const attribute of rawAttributes!.matchAll(ATTRIBUTE)) {
      attributes.set(attribute[1]!, decode(attribute[2] ?? attribute[3] ?? ""));
    }
    const element: Element = { name: name!, attributes, children: [] };
    stack.at(-1)!.children.push(element);
    if (selfClosing !== "/") stack.push(element);
  }
  if (stack.length !== 1) throw new Error("the report ends inside an element");
  return root;
}

function collectCases(suite: Element, path: string[], into: Element[], names: string[][]): void {
  for (const child of suite.children) {
    if (child.name === "testcase") {
      into.push(child);
      names.push(path);
    } else if (child.name === "testsuite") {
      collectCases(child, [...path, child.attributes.get("name") ?? ""], into, names);
    }
  }
}

/** Read one report. Paths are normalized to forward slashes. */
export function readReport(text: string): ReportReading {
  let document: Element;
  try {
    document = parseXml(text);
  } catch (error) {
    return { ok: false, problem: `unreadable report: ${(error as Error).message}` };
  }
  const suites = document.children.find((child) => child.name === "testsuites");
  if (suites === undefined) return { ok: false, problem: "the report has no testsuites element" };
  const files = new Map<string, { tests: number; failed: FailedTest[] }>();
  for (const suite of suites.children) {
    if (suite.name !== "testsuite") continue;
    const file = (suite.attributes.get("file") ?? suite.attributes.get("name") ?? "").replaceAll(
      "\\",
      "/",
    );
    if (file === "") return { ok: false, problem: "a testsuite names no file" };
    const cases: Element[] = [];
    const names: string[][] = [];
    collectCases(suite, [], cases, names);
    const entry = files.get(file) ?? { tests: 0, failed: [] };
    for (const [index, testCase] of cases.entries()) {
      entry.tests += 1;
      const problem = testCase.children.find(
        (child) => child.name === "failure" || child.name === "error",
      );
      if (problem === undefined) continue;
      const id = [...names[index]!, testCase.attributes.get("name") ?? ""].join(" > ");
      entry.failed.push({ id, kind: problem.attributes.get("type") ?? problem.name });
    }
    files.set(file, entry);
  }
  return {
    ok: true,
    files: [...files.entries()].map(([file, entry]) => ({ file, ...entry })),
  };
}
