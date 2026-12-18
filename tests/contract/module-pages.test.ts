/**
 * The shape of the contract pages under `docs/modules/` (rules T1, T2
 * and the exceptions paragraph of `docs/module-conventions.md`): at most
 * 80 lines, a title naming the module, `## State`, three to seven
 * numbered promises for a module of tier 1 or 2, and `## Exceptions`
 * lines that name a Review rule and the condition that ends them. Every
 * declared module has a page. The rule kinds are read from the
 * conventions, the tiers from the catalogue and the declared modules
 * from the tree, so a change to any of them is checked as it is.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { listTreeFiles } from "../../scripts/boundaries/tree-files.ts";
import { listDeclarations } from "../../scripts/boundaries/units.ts";

const REPO = resolve(import.meta.dir, "..", "..");
const PAGES_DIR = "docs/modules";
const CONVENTIONS = "docs/module-conventions.md";
const CATALOGUE = "docs/module-catalogue.json";
const PAGE_SUFFIX = ".md";

/** Live registers under the directory that are no module contract page. */
const NON_CONTRACT_PAGES: ReadonlySet<string> = new Set(["docs/modules/forwarding-paths.md"]);

const MAX_LINES = 80;
const MIN_PROMISES = 3;
const MAX_PROMISES = 7;
const PROMISED_TIERS: ReadonlySet<number> = new Set([1, 2]);

const STATE = "## State";
const PROMISES = "## Promises";
const EXCEPTIONS = "## Exceptions";
const PROMISE_LINE = /^\d+\. /;
const EXCEPTION_LINE = /^- ([A-Z][0-9]+) \S.*: until \S.*$/;
const RULE_ID = /\*\*([A-Z][0-9]+)\.\*\*/g;
const RULE_KIND = /_(Static|Review)\._/g;

/** The kind of each rule of the conventions: the first kind mark after its id. */
function ruleKinds(text: string): Map<string, string> {
  const marks = [
    ...[...text.matchAll(RULE_ID)].map((match) => ({ at: match.index, id: match[1]! })),
    ...[...text.matchAll(RULE_KIND)].map((match) => ({ at: match.index, kind: match[1]! })),
  ].toSorted((a, b) => a.at - b.at);
  const kinds = new Map<string, string>();
  let current: string | null = null;
  for (const mark of marks) {
    if ("id" in mark) current = mark.id;
    else if (current !== null && !kinds.has(current)) kinds.set(current, mark.kind);
  }
  return kinds;
}

/** The lines of each `## ` section of a page, by heading, those of a repeated heading together. */
function sections(lines: ReadonlyArray<string>): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of lines) {
    if (line.startsWith("## ")) {
      const heading = line.trim();
      current = found.get(heading) ?? [];
      found.set(heading, current);
    } else if (current !== null && line.trim() !== "") {
      current.push(line);
    }
  }
  return found;
}

/** The defects of the page of module `name`, each naming the page. */
function pageDefects(
  page: string,
  name: string,
  text: string,
  tier: number | undefined,
  kinds: ReadonlyMap<string, string>,
): string[] {
  const lines = text.replace(/\n$/, "").split("\n");
  const defects: string[] = [];
  const defect = (detail: string): void => {
    defects.push(`${page}: ${detail}`);
  };
  if (lines.length > MAX_LINES) defect(`${lines.length} lines, more than ${MAX_LINES}`);
  if (!lines[0]!.startsWith("# ") || !lines[0]!.includes(`\`${name}\``)) {
    defect(`the title does not name ${name}`);
  }
  if (tier === undefined) defect(`no row of ${CATALOGUE} names ${name}`);
  const parts = sections(lines);
  if (!parts.has(STATE)) defect(`no ${STATE} section`);
  if (tier !== undefined && PROMISED_TIERS.has(tier)) {
    const promises = (parts.get(PROMISES) ?? []).filter((line) => PROMISE_LINE.test(line));
    if (promises.length < MIN_PROMISES || promises.length > MAX_PROMISES) {
      defect(
        `${promises.length} numbered promises for tier ${tier}, not ${MIN_PROMISES} to ${MAX_PROMISES}`,
      );
    }
  }
  for (const line of parts.get(EXCEPTIONS) ?? []) {
    const match = EXCEPTION_LINE.exec(line);
    if (match === null)
      defect(`"${line}" does not read "- <rule id> <subject>: until <condition>"`);
    else if (kinds.get(match[1]!) !== "Review") defect(`"${line}" names no Review rule`);
  }
  return defects;
}

function repoPath(...parts: ReadonlyArray<string>): string {
  return join(REPO, ...parts.flatMap((part) => part.split("/")));
}

function pagePaths(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pagePaths(path);
    return entry.name.endsWith(PAGE_SUFFIX) ? [path] : [];
  });
}

const KINDS = ruleKinds(readFileSync(repoPath(CONVENTIONS), "utf8"));
const TIERS = new Map(
  (
    JSON.parse(readFileSync(repoPath(CATALOGUE), "utf8")) as {
      modules: ReadonlyArray<{ name: string; tier: number }>;
    }
  ).modules.map((row) => [row.name, row.tier] as const),
);

describe("the contract pages under docs/modules", () => {
  test("every page has the shape its tier requires", () => {
    const defects = pagePaths(repoPath(PAGES_DIR)).flatMap((path) => {
      const page = relative(REPO, path).split(sep).join("/");
      if (NON_CONTRACT_PAGES.has(page)) return [];
      const name = page.slice(PAGES_DIR.length + 1, -PAGE_SUFFIX.length);
      return pageDefects(page, name, readFileSync(path, "utf8"), TIERS.get(name), KINDS);
    });
    expect(defects).toEqual([]);
  });

  test("every declared module has a page", () => {
    const missing = listDeclarations(listTreeFiles(REPO))
      .filter((declaration) => declaration.placed)
      .map((declaration) => declaration.unit!)
      .filter((name) => !existsSync(repoPath(PAGES_DIR, `${name}${PAGE_SUFFIX}`)))
      .map((name) => `${name} has no page under ${PAGES_DIR}`);
    expect(missing).toEqual([]);
  });

  test("the conventions mark the rules the page names by kind", () => {
    expect(KINDS.get("C1")).toBe("Review");
    expect(KINDS.get("S1")).toBe("Review");
    expect(KINDS.get("C2")).toBe("Static");
  });
});

/** A synthetic page of `core/x` of a tier, with numbered promises and more lines. */
const page = (tier: number, promises: number, more: ReadonlyArray<string> = []): string =>
  [
    "# Module `core/x`",
    "",
    STATE,
    "",
    "No state.",
    ...(tier === 0
      ? []
      : ["", PROMISES, "", ...Array.from({ length: promises }, (_, i) => `${i + 1}. A promise.`)]),
    ...more,
  ].join("\n");

describe("the defects the shape test names", () => {
  const PAGE = "docs/modules/core/x.md";

  test("a valid page of each tier", () => {
    expect(pageDefects(PAGE, "core/x", page(0, 0), 0, KINDS)).toEqual([]);
    expect(pageDefects(PAGE, "core/x", page(1, 3), 1, KINDS)).toEqual([]);
    const excepted = page(1, 7, ["", EXCEPTIONS, "", "- S1 the memo: until a handle holds it"]);
    expect(pageDefects(PAGE, "core/x", excepted, 1, KINDS)).toEqual([]);
  });

  test("an eighth promise", () => {
    expect(pageDefects(PAGE, "core/x", page(1, 8), 1, KINDS)).toEqual([
      `${PAGE}: 8 numbered promises for tier 1, not 3 to 7`,
    ]);
  });

  test("an 81st line", () => {
    const long = page(
      0,
      0,
      Array.from({ length: 76 }, () => "More text."),
    );
    expect(pageDefects(PAGE, "core/x", long, 0, KINDS)).toEqual([
      `${PAGE}: 81 lines, more than 80`,
    ]);
  });

  test("an exception without its end, and one that names a Static rule", () => {
    const lines = [
      "",
      EXCEPTIONS,
      "",
      "- S1 the memo",
      "- C2 the read of process.env: until it is cut",
    ];
    expect(pageDefects(PAGE, "core/x", page(0, 0, lines), 0, KINDS)).toEqual([
      `${PAGE}: "- S1 the memo" does not read "- <rule id> <subject>: until <condition>"`,
      `${PAGE}: "- C2 the read of process.env: until it is cut" names no Review rule`,
    ]);
  });

  test("a violation split across two headings of the same name", () => {
    const more = [
      "",
      PROMISES,
      "",
      ...Array.from({ length: 4 }, (_, i) => `${i + 5}. A promise.`),
      "",
      EXCEPTIONS,
      "",
      "- C2 the read of process.env: until it is cut",
      "",
      EXCEPTIONS,
      "",
      "- S1 the memo: until a handle holds it",
    ];
    expect(pageDefects(PAGE, "core/x", page(1, 4, more), 1, KINDS)).toEqual([
      `${PAGE}: 8 numbered promises for tier 1, not 3 to 7`,
      `${PAGE}: "- C2 the read of process.env: until it is cut" names no Review rule`,
    ]);
  });

  test("a title that names another module", () => {
    expect(pageDefects(PAGE, "core/y", page(0, 0), 0, KINDS)).toEqual([
      `${PAGE}: the title does not name core/y`,
    ]);
  });
});
