/**
 * The census of durable writes reachable from the MCP tool handlers stays
 * true (change `lane-private-partition-reach`, the write rule).
 *
 * The same search as the checked-in table
 * (`lane-private-partition-reach-census.tsv`), as code
 * (`lane-private-partition-reach-census-scan.ts`): a durable-write site in
 * a module reachable from `src/mcp/` that the table does not name fails
 * here, and so does a row the code no longer has, a row with no class, or
 * a row classed as deciding from no lane read whose function now makes
 * one. A new writer is classified in the table by the rule: maintenance of
 * the machine's own state runs on the whole fold and narrows only its
 * answer (a); a write the caller addresses is judged by the whole fold
 * before its first durable step (b); a row that cannot be settled is OPEN.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { SOURCE_SCAN_BUDGET_MS } from "../helpers/source-scan-timeout.ts";
import { scanCensus, type CensusSite } from "./lane-private-partition-reach-census-scan.ts";

setDefaultTimeout(SOURCE_SCAN_BUDGET_MS);

interface Row {
  readonly key: string;
  readonly class: string;
  readonly note: string;
  /** The number of calls of the primitive in the function when the row was reviewed. */
  readonly calls: number;
}

const CLASSES = new Set([
  "no-lane-decision",
  "a-shown",
  "a-fixed",
  "b-guarded",
  "b-fixed",
  "call-record",
  "primitive",
  "name-collision",
  "not-reachable",
  "OPEN",
]);

/** The rows of a census table: one tab-separated row per key, `#` lines are comments. */
function rowsOf(text: string): Row[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("#"))
    .map((line) => {
      const [key = "", cls = "", note = "", calls = ""] = line.split("\t");
      return { key, class: cls, note, calls: /^\d+$/.test(calls) ? Number(calls) : Number.NaN };
    });
}

const tableText = readFileSync(
  join(import.meta.dir, "lane-private-partition-reach-census.tsv"),
  "utf8",
);
/** The checked-in table. */
const table: Row[] = rowsOf(tableText);

/**
 * The rows whose reviewed call count is not the number of calls the scan
 * finds in the function now: a call added after the review (or one
 * removed) is reviewed again before the count is changed.
 */
function callCountDefects(rows: ReadonlyArray<Row>, scanned: ReadonlyArray<CensusSite>): string[] {
  const found = new Map(scanned.map((s) => [s.key, s.lines.length]));
  return rows
    .filter((r) => found.has(r.key) && found.get(r.key) !== r.calls)
    .map((r) => `${r.key}: reviewed ${r.calls} call(s), found ${found.get(r.key)}`);
}

/** The header line that records the rows no handler is found above. */
const NO_HANDLER_HEADER = /^# Rows with no handler ancestor[^:\n]*: (\d+)$/m;

/** The header's count of rows with no handler ancestor, against the scan's. */
function noHandlerHeaderDefects(text: string, scanned: ReadonlyArray<CensusSite>): string[] {
  const m = NO_HANDLER_HEADER.exec(text);
  const found = scanned.filter((s) => s.handlers.length === 0).length;
  if (m === null) return [`no header line for the rows with no handler ancestor (found ${found})`];
  return Number(m[1]) === found
    ? []
    : [`header says ${m[1]} rows with no handler ancestor, found ${found}`];
}

describe("census of durable writes reachable from the MCP tool handlers", () => {
  const scanned = scanCensus();
  const listed = new Map(table.map((r) => [r.key, r]));

  test("every durable-write site the search finds is a row of the table", () => {
    expect(scanned.filter((s) => !listed.has(s.key)).map((s) => s.key)).toEqual([]);
  });

  test("every row of the table is still a site in the code", () => {
    const found = new Set(scanned.map((s) => s.key));
    expect(table.filter((r) => !found.has(r.key)).map((r) => r.key)).toEqual([]);
  });

  test("every row is classified, and a row with no decision read still has none", () => {
    expect(table.filter((r) => !CLASSES.has(r.class)).map((r) => r.key)).toEqual([]);
    expect(table.filter((r) => r.note.trim() === "").map((r) => r.key)).toEqual([]);
    const reads = new Map(scanned.map((s) => [s.key, s.laneReads]));
    expect(
      table
        .filter((r) => r.class === "no-lane-decision" && (reads.get(r.key)?.length ?? 0) > 0)
        .map((r) => `${r.key}: ${reads.get(r.key)!.join(",")}`),
    ).toEqual([]);
  });

  test("every row records the call count it was reviewed at, and the code still has that many", () => {
    expect(table.filter((r) => Number.isNaN(r.calls)).map((r) => r.key)).toEqual([]);
    expect(callCountDefects(table, scanned)).toEqual([]);
  });

  test("the header records the rows with no handler ancestor", () => {
    expect(noHandlerHeaderDefects(tableText, scanned)).toEqual([]);
  });
});

/** A handler module under `src/mcp/` that calls each of `names` from `src/core/save.ts`. */
const handler = (names: ReadonlyArray<string>): string =>
  [
    `import { ${names.join(", ")} } from "../core/save.ts";`,
    "export function handle(vault: string): void {",
    ...names.map((n) => `  ${n}(vault);`),
    "}",
    "",
  ].join("\n");

/**
 * The opener of a rules handle fixture, with the groups `signals` and
 * `mirror`, each returning the member lines given (`writeSignal` and
 * `mirrorSignal` by default, each on one line).
 */
const rulesOpener = (
  members: { readonly writeSignal?: string | null; readonly mirrorSignal?: string | null } = {},
): string =>
  [
    "export function openRules() {",
    "  return {",
    "    async signals() {",
    "      const [signal, signalState] = await Promise.all([",
    '        import("./signal.ts"),',
    '        import("./signal-state.ts"),',
    "      ]);",
    "      return {",
    ...(members.writeSignal === undefined
      ? ["        writeSignal: signal.writeSignal,"]
      : members.writeSignal === null
        ? []
        : [members.writeSignal]),
    "        storeSignal: signalState.storeSignal,",
    "      };",
    "    },",
    "    async mirror() {",
    '      const signal = await import("./shared-namespace.ts");',
    "      return {",
    ...(members.mirrorSignal === undefined
      ? ["        mirrorSignal: signal.mirrorSignal,"]
      : members.mirrorSignal === null
        ? []
        : [members.mirrorSignal]),
    "      };",
    "    },",
    "  };",
    "}",
    "",
  ].join("\n");

/** A tree whose handler module is `handler` and whose opener returns the member lines `members`. */
const rulesTree = (
  handlerText: string,
  members: { readonly writeSignal?: string | null; readonly mirrorSignal?: string | null } = {},
): Record<string, string> => ({
  "src/mcp/handler.ts": handlerText,
  "src/core/rules/index.ts": 'export { openRules } from "./open.ts";\n',
  "src/core/rules/open.ts": rulesOpener(members),
  "src/core/rules/signal.ts": [
    'import { writeLaneText } from "../../store/lane-pages.ts";',
    "export function writeSignal(vault: string): void {",
    '  writeLaneText(vault, "a.md", "x");',
    "}",
    "",
  ].join("\n"),
  "src/core/rules/signal-state.ts": "export function storeSignal(): void {}\n",
  "src/core/rules/shared-namespace.ts": [
    'import { writeLaneText } from "../../store/lane-pages.ts";',
    "export function mirrorSignal(vault: string): void {",
    '  writeLaneText(vault, "m.md", "y");',
    "}",
    "",
  ].join("\n"),
});

/** The files of a claims door whose opener forwards `member` of `<file>.ts` in the group `<file>`. */
const claimsDoor = (file: string, member: string): Record<string, string> => ({
  "src/core/claims/index.ts": 'export { openClaims } from "./open.ts";\n',
  "src/core/claims/open.ts": [
    "export function openClaims() {",
    "  return {",
    `    async ${file}() {`,
    `      const loaded = await import("./${file}.ts");`,
    "      return {",
    `        ${member}: loaded.${member},`,
    "      };",
    "    },",
    "  };",
    "}",
    "",
  ].join("\n"),
});

/** A handler module whose function `handle` runs `body`. */
const DOOR = '"../core/rules/index.ts"';
const handleBody = (body: string): string =>
  [
    "export async function handle(vault: string): Promise<void> {",
    ...body
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => `  ${line}`),
    "}",
    "",
  ].join("\n");

/** The handlers above the write row `key`, or `undefined` when the scan has no such row. */
const handlersIn = (
  sites: ReadonlyArray<CensusSite>,
  key: string,
): ReadonlyArray<string> | undefined => sites.find((s) => s.key === key)?.handlers;

/** The two write rows a rules handle fixture can reach, as `[signal, mirror]` handlers. */
const SIGNAL_KEY = "src/core/rules/signal.ts::writeSignal::writeLaneText";
const MIRROR_KEY = "src/core/rules/shared-namespace.ts::mirrorSignal::writeLaneText";
/** The opener each light door exports. */
const FIXTURE_OPENERS = {
  rules: "openRules",
  claims: "openClaims",
  "brain/notes": "openNotes",
  "brain/portability": "openPortability",
  "brain/link-graph": "openLinkGraph",
  "decision-model": "openDecisionModel",
  search: "openSearch",
  board: "openBoard",
  dream: "openDream",
  topics: "openTopics",
  upkeep: "openUpkeep",
  "project-history": "openProjectHistory",
  "store-migration": "openStoreMigration",
  "brain/doctor": "openDoctor",
  install: "openInstall",
  maintenance: "openMaintenance",
  pages: "openPages",
} as const;
/** The doors a rules handle fixture is run for: itself, and the same tree as each other light door. */
const FIXTURE_DOORS = [
  "rules",
  "claims",
  "brain/notes",
  "brain/portability",
  "brain/link-graph",
  "decision-model",
  "search",
  "board",
  "dream",
  "topics",
  "upkeep",
  "project-history",
  "store-migration",
  "brain/doctor",
  "install",
  "maintenance",
  "pages",
] as const;
/** The doors whose groups the census follows once a reachable module loads them. */
const BY_GROUP_DOORS = [
  "brain/notes",
  "brain/portability",
  "brain/link-graph",
  "decision-model",
  "search",
  "board",
  "dream",
  "topics",
  "upkeep",
  "project-history",
  "store-migration",
  "brain/doctor",
  "install",
  "maintenance",
  "pages",
] as const;
type FixtureDoor = (typeof FIXTURE_DOORS)[number];
/** The opener's file in the folder of `door`. */
const openerFileOf = (door: FixtureDoor): string =>
  door === "pages" ? "load-pages.ts" : "open.ts";
/** The text of a rules handle fixture written for `door`: its folder, its opener and the opener's file renamed. */
const asDoor = (text: string, door: FixtureDoor): string =>
  door === "rules"
    ? text
    : text
        .replaceAll("core/rules/open.ts", `core/${door}/${openerFileOf(door)}`)
        .replaceAll('"./open.ts"', `"./${openerFileOf(door)}"`)
        .replaceAll("core/rules/", `core/${door}/`)
        .replaceAll("openRules", FIXTURE_OPENERS[door]);
/** A rules handle fixture as the tree of `door`. */
const treeFor = (files: Record<string, string>, door: FixtureDoor): Record<string, string> =>
  Object.fromEntries(
    Object.entries(files).map(([path, text]) => [asDoor(path, door), asDoor(text, door)]),
  );

/** The body of a handler that binds the `signals` group across the lines the formatter gives it. */
const BOUND_SIGNALS = `const rules = await (
    await import(${DOOR})
  )
    .openRules()
    .groups("signals");
  rules.writeSignal(vault);`;

describe("the census search on a small tree", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0).toReversed()) rmSync(root, { recursive: true, force: true });
  });

  /** A repository holding only `files` (paths relative to it), for the search. */
  function tree(files: Record<string, string>): { repo: string; src: string } {
    const repo = mkdtempSync(join(tmpdir(), "o2b-census-"));
    roots.push(repo);
    for (const [rel, body] of Object.entries(files)) {
      const path = join(repo, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, body);
    }
    return { repo, src: join(repo, "src") };
  }

  /** The handlers above the two write rows a rules handle fixture reaches, as `[signal, mirror]`. */
  const handlersOf = (
    files: Record<string, string>,
    door: FixtureDoor = "rules",
  ): [unknown, unknown] => {
    const scanned = scanCensus(tree(treeFor(files, door)));
    return [
      handlersIn(scanned, asDoor(SIGNAL_KEY, door)),
      handlersIn(scanned, asDoor(MIRROR_KEY, door)),
    ];
  };

  test("an aliased import of a write primitive is a call of it, named or through a namespace", () => {
    const fixture = tree({
      "src/mcp/handler.ts": handler(["saveOne", "saveTwo"]),
      "src/core/lane-alias.ts":
        'export { writeLanePage as store } from "../store/lane-pages.ts";\n',
      "src/core/save.ts": [
        'import { writeLaneText as put } from "../store/lane-pages.ts";',
        'import * as lanes from "./lane-alias.ts";',
        "export function saveOne(vault: string): void {",
        '  put(vault, "a.md", "x");',
        "}",
        "export function saveTwo(vault: string): void {",
        '  lanes.store(vault, "b.md", "y");',
        "}",
        "",
      ].join("\n"),
    });
    const keys = scanCensus(fixture).map((s) => s.key);
    expect(keys).toContain("src/core/save.ts::saveOne::writeLaneText");
    expect(keys).toContain("src/core/save.ts::saveTwo::writeLanePage");
  });

  test("a second call in a listed function fails the reviewed call count", () => {
    const fixture = tree({
      "src/mcp/handler.ts": handler(["saveTwice"]),
      "src/core/save.ts": [
        'import { writeLaneText } from "../store/lane-pages.ts";',
        "export function saveTwice(vault: string): void {",
        '  writeLaneText(vault, "a.md", "x");',
        '  writeLaneText(vault, "b.md", "y");',
        "}",
        "",
      ].join("\n"),
    });
    const scanned = scanCensus(fixture);
    const key = "src/core/save.ts::saveTwice::writeLaneText";
    expect(callCountDefects(rowsOf(`${key}\tb-guarded\treviewed\t1\n`), scanned)).toEqual([
      `${key}: reviewed 1 call(s), found 2`,
    ]);
    expect(callCountDefects(rowsOf(`${key}\tb-guarded\treviewed\t2\n`), scanned)).toEqual([]);
  });

  test("a dynamic import named by a literal is followed, and the names it binds are calls", () => {
    const fixture = tree({
      "src/mcp/handler.ts": [
        "export async function handle(vault: string): Promise<void> {",
        '  const { saveOne } = await import("../core/save.ts");',
        "  saveOne(vault);",
        '  const door = await import("../core/save.ts");',
        "  const { saveTwo: second } = door;",
        "  second(vault);",
        "}",
        "export function later(vault: string): Promise<void> {",
        "  return (async () => {",
        '    const { saveThree } = await import("../core/save.ts");',
        "    saveThree(vault);",
        "  })();",
        "}",
        'export const loaders = { lazy: () => import("../core/lazy.ts") };',
        "",
      ].join("\n"),
      "src/core/save.ts": [
        'import { writeLaneText } from "../store/lane-pages.ts";',
        "export function saveOne(vault: string): void {",
        '  writeLaneText(vault, "a.md", "x");',
        "}",
        "export function saveTwo(vault: string): void {",
        '  writeLaneText(vault, "b.md", "y");',
        "}",
        "export function saveThree(vault: string): void {",
        '  writeLaneText(vault, "c.md", "z");',
        "}",
        "",
      ].join("\n"),
      "src/core/lazy.ts": [
        'import { writeLaneText } from "../store/lane-pages.ts";',
        "export function lazyWrite(vault: string): void {",
        '  writeLaneText(vault, "d.md", "w");',
        "}",
        "",
      ].join("\n"),
    });
    const scanned = scanCensus(fixture);
    const site = (key: string): CensusSite | undefined => scanned.find((s) => s.key === key);
    expect(site("src/core/save.ts::saveOne::writeLaneText")?.handlers).toEqual(["handle"]);
    expect(site("src/core/save.ts::saveTwo::writeLaneText")?.handlers).toEqual(["handle"]);
    // A closure a function returns runs inside that function, not in one named `return`.
    expect(site("src/core/save.ts::saveThree::writeLaneText")?.handlers).toEqual(["later"]);
    // A module only a lazy loader names is reached, so its writes are rows.
    expect(site("src/core/lazy.ts::lazyWrite::writeLaneText")).toBeDefined();
  });

  test("a claims operation called on the policy a rule writer receives is the edge of the import it replaces", () => {
    const fixture = tree({
      "src/mcp/handler.ts": handler(["saveByImport", "saveByPort"]),
      "src/core/rules/claims-port.ts": [
        'import type { ClaimsEndsGroup } from "../claims/index.ts";',
        "export interface RuleClaimsPort {",
        '  readonly listEnds: ClaimsEndsGroup["listEnds"];',
        "}",
        "",
      ].join("\n"),
      ...claimsDoor("ends", "listEnds"),
      "src/core/claims/ends.ts": [
        'import { listLaneFiles } from "../../store/lane-pages.ts";',
        "export function listEnds(vault: string): string[] {",
        '  return listLaneFiles(vault, "ends");',
        "}",
        "",
      ].join("\n"),
      "src/core/save.ts": [
        'import { writeLaneText } from "../store/lane-pages.ts";',
        'import { listEnds } from "./claims/ends.ts";',
        "export function saveByImport(vault: string): void {",
        '  if (listEnds(vault).length === 0) writeLaneText(vault, "a.md", "x");',
        "}",
        "export function saveByPort(",
        "  vault: string,",
        "  opts: { readonly policy: { listEnds(v: string): string[] } },",
        "): void {",
        '  if (opts.policy.listEnds(vault).length === 0) writeLaneText(vault, "b.md", "y");',
        "}",
        "",
      ].join("\n"),
    });
    const scanned = scanCensus(fixture);
    const reads = (key: string): string[] | undefined =>
      scanned.find((s) => s.key === key)?.laneReads;
    // The static import is still counted, and the port call is the same edge.
    expect(reads("src/core/save.ts::saveByImport::writeLaneText")).toContain(
      "via:listEnds@ends.ts",
    );
    expect(reads("src/core/save.ts::saveByPort::writeLaneText")).toContain("via:listEnds@ends.ts");
  });

  test("a caller's port declared in a form the census cannot read fails it", () => {
    const scanPorts = (files: Record<string, string>): unknown =>
      scanCensus(tree({ "src/mcp/handler.ts": "export function handle(): void {}\n", ...files }));
    for (const header of [
      "export interface RuleClaimsPort\n{\n",
      "export interface RuleClaimsPort extends Other {\n",
      "export type RuleClaimsPort = {\n",
    ]) {
      expect(() =>
        scanPorts({
          "src/core/rules/claims-port.ts": `${header}  readonly listEnds: ClaimsEndsGroup["listEnds"];\n}\n`,
        }),
      ).toThrow('no "export interface RuleClaimsPort {" the census can follow');
    }
    expect(() =>
      scanPorts({ "src/core/brain/policy/open.ts": "export type RulePolicyPort = {\n}\n" }),
    ).toThrow('no "export interface RulePolicyPort {" the census can follow');
    // A link graph member typed by a function of another name, or an optional one.
    for (const member of ["readonly build: typeof listLinks;", "readonly fold?: typeof fold;"]) {
      expect(() =>
        scanPorts({
          "src/core/brain/link-graph/links.ts": `export interface LinksPort {\n  ${member}\n}\n`,
        }),
      ).toThrow("in a form the census does not follow");
    }
  });

  test("a claims operation called on the policy across a line break is the same edge", () => {
    const fixture = tree({
      "src/mcp/split-handler.ts": [
        'import { saveBySplitPort } from "../core/split.ts";',
        "export function handle(vault: string): void {",
        "  saveBySplitPort(vault);",
        "}",
        "",
      ].join("\n"),
      "src/core/rules/claims-port.ts": [
        'import type { ClaimsEndsGroup } from "../claims/index.ts";',
        "export interface RuleClaimsPort {",
        '  readonly listEnds: ClaimsEndsGroup["listEnds"];',
        "}",
        "",
      ].join("\n"),
      ...claimsDoor("ends", "listEnds"),
      "src/core/claims/ends.ts": [
        'import { listLaneFiles } from "../../store/lane-pages.ts";',
        "export function listEnds(vault: string): string[] {",
        '  return listLaneFiles(vault, "ends");',
        "}",
        "",
      ].join("\n"),
      // No import of the claims door here: only the split port call names the read.
      "src/core/split.ts": [
        'import { writeLaneText } from "../store/lane-pages.ts";',
        "export function saveBySplitPort(",
        "  vault: string,",
        "  opts: { readonly policy: { listEnds(v: string): string[] } },",
        "): void {",
        "  const ends = opts.policy",
        "    .listEnds(vault)",
        "    .filter((e) => e.length > 0);",
        '  if (ends.length === 0) writeLaneText(vault, "c.md", "z");',
        "}",
        "",
      ].join("\n"),
    });
    const site = scanCensus(fixture).find(
      (s) => s.key === "src/core/split.ts::saveBySplitPort::writeLaneText",
    );
    expect(site?.laneReads).toContain("via:listEnds@ends.ts");
  });

  test("a member of the claims port that names nothing, or in another form, fails the census", () => {
    const scanPort = (member: string): unknown =>
      scanCensus(
        tree({
          "src/mcp/handler.ts": "export function handle(): void {}\n",
          "src/core/rules/claims-port.ts": `export interface RuleClaimsPort {\n  ${member}\n}\n`,
          ...claimsDoor("ends", "listEnds"),
          "src/core/claims/ends.ts": "export function listEnds(): void {}\n",
        }),
      );
    expect(scanPort('readonly listEnds: ClaimsEndsGroup["listEnds"];')).toEqual([]);
    expect(() => scanPort('readonly gone: ClaimsEndsGroup["gone"];')).toThrow(
      'the claims port member "gone" names nothing its door forwards',
    );
    for (const member of [
      'readonly ends: ClaimsEndsGroup["listEnds"];',
      "readonly listEnds: typeof listEnds;",
      "listEnds(vault: string): string[];",
    ]) {
      expect(() => scanPort(member)).toThrow("names no member the census can follow");
    }
  });

  test("a rules handle member is the function its file defines, through the opener's member line", () => {
    const withMember = scanCensus(tree(rulesTree(handleBody(BOUND_SIGNALS))));
    expect(withMember.find((s) => s.key === SIGNAL_KEY)?.handlers).toEqual(["handle"]);
    // Without the opener's member line the name resolves to nothing, so the census refuses the read.
    expect(() =>
      scanCensus(tree(rulesTree(handleBody(BOUND_SIGNALS), { writeSignal: null }))),
    ).toThrow(
      "src/mcp/handler.ts:7: the rules opener is used in a form the census does not follow: the member writeSignal is not one of its members",
    );
  });

  test("every followed form of an opener reaches the function its file defines", () => {
    const load = `await (await import(${DOOR})).openRules()`;
    const forms: ReadonlyArray<{
      readonly form: string;
      readonly body: string;
      readonly mirror: boolean;
    }> = [
      {
        form: "several groups bound with let and a type annotation",
        body: `let ops: RulesGroupsOf<"mirror" | "signals"> = ${load}.groups("mirror", "signals");
ops.writeSignal(vault);
ops.mirrorSignal(vault);`,
        mirror: true,
      },
      {
        form: "members destructured from a loaded group",
        body: `const { writeSignal: put, mirrorSignal } = ${load}.groups("signals", "mirror");
put(vault);
mirrorSignal(vault);`,
        mirror: true,
      },
      {
        form: "the door bound to a name first",
        body: `const door = await import(${DOOR});
const rules = await door.openRules().groups("signals");
rules.writeSignal(vault);`,
        mirror: false,
      },
      {
        form: "a bound group destructured in a second statement",
        body: `const rules = ${load}.groups("signals", "mirror");
const { writeSignal, mirrorSignal: mirror } = rules;
writeSignal(vault);
mirror(vault);`,
        mirror: true,
      },
      {
        form: "the opener destructured from the door under an alias",
        body: `const { openRules: open } = await import(${DOOR});
const rules = await open().signals();
rules.writeSignal(vault);`,
        mirror: false,
      },
      {
        form: "a handle bound first",
        body: `const opened = ${load};
const rules = await opened.signals();
rules.writeSignal(vault);`,
        mirror: false,
      },
      {
        form: "a member called inline on the loaded group",
        body: `await (await ${load}.signals()).writeSignal(vault);
await (await ${load}.mirror()).mirrorSignal(vault);`,
        mirror: true,
      },
      {
        form: "a member passed on as a value",
        body: `const rules = ${load}.signals();
run(vault, rules.writeSignal);`,
        mirror: false,
      },
      {
        form: "a member compared before it is called",
        body: `const rules = ${load}.signals();
if (rules.writeSignal !== null) {
  rules.writeSignal(vault);
}`,
        mirror: false,
      },
    ];
    for (const door of FIXTURE_DOORS) {
      for (const { form, body, mirror } of forms) {
        expect([door, form, ...handlersOf(rulesTree(handleBody(body)), door)]).toEqual([
          door,
          form,
          ["handle"],
          // A group of a handle followed by group that no module loads adds no row at all.
          mirror ? ["handle"] : BY_GROUP_DOORS.some((name) => name === door) ? undefined : [],
        ]);
      }
    }
    // The opener imported by a static value import, as a whole module file.
    const [signal] = handlersOf(
      rulesTree(
        [
          'import { openRules as open } from "../core/rules/index.ts";',
          "",
          handleBody("const rules = await open().signals();\nrules.writeSignal(vault);"),
        ].join("\n"),
      ),
    );
    expect(signal).toEqual(["handle"]);
    // The door imported as a namespace.
    const [throughNamespace] = handlersOf(
      rulesTree(
        [
          'import * as door from "../core/rules/index.ts";',
          "",
          handleBody("const rules = await door.openRules().signals();\nrules.writeSignal(vault);"),
        ].join("\n"),
      ),
    );
    expect(throughNamespace).toEqual(["handle"]);
  });

  test.each([...BY_GROUP_DOORS])(
    "a group of the %s handle no reachable module loads adds no write row",
    (door) => {
      const keysOf = (body: string): ReadonlyArray<boolean> => {
        const keys = scanCensus(tree(treeFor(rulesTree(handleBody(body)), door))).map((s) => s.key);
        return [SIGNAL_KEY, MIRROR_KEY].map((key) => keys.includes(asDoor(key, door)));
      };
      const load = `const rules = await (await import(${DOOR})).openRules()`;
      const read = "rules.writeSignal(vault);";
      // Only the group the handler names is followed, by its own method or through `groups`.
      expect(keysOf(`${load}.signals();\n${read}`)).toEqual([true, false]);
      expect(keysOf(`${load}.groups("signals");\n${read}`)).toEqual([true, false]);
      expect(keysOf(`${load}.groups("signals", "mirror");\n${read}`)).toEqual([true, true]);
      // Names the census cannot read stand for every group.
      expect(keysOf(`${load}.groups(...names);\n${read}`)).toEqual([true, true]);
      // The import of a group is followed on its own: a loaded group may load another one.
      const chained = scanCensus(
        tree({
          ...treeFor(rulesTree(handleBody(`${load}.signals();\n${read}`)), door),
          [`src/core/${door}/signal-state.ts`]: [
            "export async function storeSignal(vault: string): Promise<void> {",
            `  const { mirrorSignal } = await (await import("./index.ts")).${FIXTURE_OPENERS[door]}().mirror();`,
            "  mirrorSignal(vault);",
            "}",
            "",
          ].join("\n"),
        }),
      ).map((s) => s.key);
      expect(chained).toContain(asDoor(MIRROR_KEY, door));
    },
  );

  test("an opener forwards its members and calls none, so it is no reader above their writes", () => {
    const files = {
      ...rulesTree(handleBody(BOUND_SIGNALS)),
      // Each group binds its one module to a name of its own, so both members are calls the opener's text names.
      "src/core/rules/open.ts": [
        "export function openRules() {",
        "  return {",
        "    async signals() {",
        '      const signal = await import("./signal.ts");',
        "      return {",
        "        writeSignal: signal.writeSignal,",
        "      };",
        "    },",
        "    async state() {",
        '      const signalState = await import("./signal-state.ts");',
        "      return {",
        "        storeSignal: signalState.storeSignal,",
        "      };",
        "    },",
        "  };",
        "}",
        "",
      ].join("\n"),
      "src/core/rules/signal-state.ts": [
        'import { listLaneFiles } from "../../store/lane-pages.ts";',
        "export function storeSignal(vault: string): string[] {",
        '  return listLaneFiles(vault, "signals");',
        "}",
        "",
      ].join("\n"),
    };
    for (const door of FIXTURE_DOORS) {
      const site = scanCensus(tree(treeFor(files, door))).find(
        (s) => s.key === asDoor(SIGNAL_KEY, door),
      );
      expect([door, site?.handlers, site?.laneReads]).toEqual([door, ["handle"], []]);
    }
  });

  test("a package import in the opener's Promise.all binds its local to no module file", () => {
    const files = rulesTree(handleBody(BOUND_SIGNALS));
    const [signal] = handlersOf({
      ...files,
      "src/core/rules/open.ts": files["src/core/rules/open.ts"]!.replace(
        "const [signal, signalState]",
        "const [path, signal, signalState]",
      ).replace('import("./signal.ts"),', 'import("node:path"),\n        import("./signal.ts"),'),
    });
    expect(signal).toEqual(["handle"]);
  });

  test("a member line the formatter wrapped is the function its file defines", () => {
    const wrapped = {
      mirrorSignal: "        mirrorSignal:\n          signal.mirrorSignal,",
    };
    const [signal, mirror] = handlersOf(
      rulesTree(
        handleBody(`const rules = await (await import(${DOOR})).openRules().groups("signals", "mirror");
rules.writeSignal(vault);
rules.mirrorSignal(vault);`),
        wrapped,
      ),
    );
    expect([signal, mirror]).toEqual([["handle"], ["handle"]]);
  });

  test("an opener call written inside a string or comment is not a use", () => {
    const load = `await (await import(${DOOR})).openRules()`;
    const [signal] = handlersOf(
      rulesTree(
        handleBody(
          [
            `const rules = ${load}.signals();`,
            'const openerExample = "openRules()";',
            'const memberExample = "rules.writeSignal(vault)";',
            "// rules.writeSignal(vault);",
            "return openerExample + memberExample;",
          ].join("\n"),
        ),
      ),
    );
    expect(signal).toEqual([]);
  });

  test("a door, opener or handle declared inside a string binds no name", () => {
    const quoted = [
      `'const rules = await import(${DOOR});'`,
      `'import * as rules from ${DOOR};'`,
      `'import { openRules as rules } from ${DOOR};'`,
      `'const { openRules: rules } = await import(${DOOR});'`,
      `\`const rules = await import(${DOOR});\``,
    ];
    for (const door of FIXTURE_DOORS) {
      for (const example of quoted) {
        // `rules` is a plain value of the code, which only a bound name may not be.
        const body = `const example = ${example};\nconst rules = vault;\nreturn [example, rules];`;
        const reached = handlersOf(rulesTree(handleBody(body)), door).flatMap((h) => h ?? []);
        expect([door, example, reached]).toEqual([door, example, []]);
      }
    }
  });

  test("a string before the opener call lends its binding no name", () => {
    const body = `const note = "const fake: ", real = await (await import(${DOOR})).openRules().signals();\nreturn [note, real];`;
    expect(() => handlersOf(rulesTree(handleBody(body)))).toThrow(
      "the rules opener is used in a form the census does not follow",
    );
  });

  test("a member read without a call names a member the opener forwards", () => {
    const load = `await (await import(${DOOR})).openRules()`;
    const unknown: ReadonlyArray<{ readonly form: string; readonly body: string; line: number }> = [
      {
        form: "compared, never called",
        body: `const ops = ${load}.signals();\nreturn ops.notAMember !== undefined;`,
        line: 3,
      },
      {
        form: "destructured from the load and unused",
        body: `const { notAMember } = ${load}.signals();\nreturn vault;`,
        line: 2,
      },
      {
        form: "destructured from the bound group and unused",
        body: `const ops = ${load}.signals();\nconst { notAMember: spare } = ops;\nreturn vault;`,
        line: 3,
      },
    ];
    for (const door of FIXTURE_DOORS) {
      for (const { form, body, line } of unknown) {
        let message = "no refusal";
        try {
          handlersOf(rulesTree(handleBody(body)), door);
        } catch (error) {
          message = String((error as Error).message);
        }
        expect([door, form, message]).toEqual([
          door,
          form,
          expect.stringContaining(
            `src/mcp/handler.ts:${line}: the ${door} opener is used in a form the census does not follow: ` +
              "the member notAMember is not one of its members",
          ),
        ]);
      }
    }
    const known = `const ops = ${load}.signals();\nconst { writeSignal } = ops;\nreturn ops.writeSignal !== undefined;`;
    expect(() => handlersOf(rulesTree(handleBody(known)))).not.toThrow();
  });

  test("a commented or quoted import declaration in the opener binds nothing", () => {
    const files = rulesTree(
      handleBody(`const rules = await (await import(${DOOR})).openRules().groups("signals", "mirror");
rules.writeSignal(vault);
rules.mirrorSignal(vault);`),
    );
    const opener = files["src/core/rules/open.ts"]!.replace(
      "      ]);",
      [
        "      ]);",
        '      // const [signal, signalState] = await Promise.all([import("./shared-namespace.ts"), import("./signal-state.ts")]);',
        '      const quotedPromise = `const [signal, signalState] = await Promise.all([import("./shared-namespace.ts"), import("./signal-state.ts")]);`;',
      ].join("\n"),
    ).replace(
      '      const signal = await import("./shared-namespace.ts");',
      [
        '      const signal = await import("./shared-namespace.ts");',
        '      // const signal = await import("./signal.ts");',
        '      const quotedImport = `const signal = await import("./signal.ts");`;',
      ].join("\n"),
    );
    const [signal, mirror] = handlersOf({ ...files, "src/core/rules/open.ts": opener });
    expect([signal, mirror]).toEqual([["handle"], ["handle"]]);
  });

  test("conflicting module bindings in one opener method fail the census with both lines", () => {
    const files = rulesTree(handleBody(BOUND_SIGNALS));
    const open = files["src/core/rules/open.ts"]!.replace(
      "      ]);",
      '      ]);\n      const signal = await import("./shared-namespace.ts");',
    );
    for (const door of FIXTURE_DOORS) {
      const conflicting = treeFor({ ...files, "src/core/rules/open.ts": open }, door);
      expect(() => scanCensus(tree(conflicting))).toThrow(
        `src/core/${door}/${openerFileOf(door)}:8: the ${door} opener binds signal to two modules in one method (lines 4 and 8)`,
      );
    }
  });

  test("conflicting member aliases in one file fail the census naming the line", () => {
    const cases: ReadonlyArray<{
      readonly form: string;
      readonly lines: ReadonlyArray<string>;
      readonly line: number;
    }> = [
      {
        form: "direct aliases",
        lines: [
          "export async function write(vault: string): Promise<void> {",
          `  const { writeSignal: put } = await (await import(${DOOR})).openRules().signals();`,
          "  put(vault);",
          "}",
          "export async function mirror(vault: string): Promise<void> {",
          `  const { mirrorSignal: put } = await (await import(${DOOR})).openRules().mirror();`,
          "  put(vault);",
          "}",
        ],
        line: 6,
      },
      {
        form: "two-step destructuring",
        lines: [
          "export async function write(vault: string): Promise<void> {",
          `  const rules = await (await import(${DOOR})).openRules().signals();`,
          "  const { writeSignal: put } = rules;",
          "  put(vault);",
          "}",
          "export async function mirror(vault: string): Promise<void> {",
          `  const rules = await (await import(${DOOR})).openRules().mirror();`,
          "  const { mirrorSignal: put } = rules;",
          "  put(vault);",
          "}",
        ],
        line: 8,
      },
      {
        form: "mixed direct and two-step aliases",
        lines: [
          "export async function write(vault: string): Promise<void> {",
          `  const { writeSignal: put } = await (await import(${DOOR})).openRules().signals();`,
          "  put(vault);",
          "}",
          "export async function mirror(vault: string): Promise<void> {",
          `  const rules = await (await import(${DOOR})).openRules().mirror();`,
          "  const { mirrorSignal: put } = rules;",
          "  put(vault);",
          "}",
        ],
        line: 7,
      },
    ];
    for (const door of FIXTURE_DOORS)
      for (const { form, lines, line } of cases) {
        const expected =
          `src/mcp/handler.ts:${line}: the ${door} opener is used in a form the census does not follow: ` +
          "the group member alias `put` names both `writeSignal` and `mirrorSignal`";
        let message = "no refusal";
        try {
          scanCensus(tree(treeFor(rulesTree(lines.join("\n")), door)));
        } catch (error) {
          message = String((error as Error).message);
        }
        expect([door, form, message]).toEqual([door, form, expect.stringContaining(expected)]);
      }
  });

  test("a use of the opener the census cannot follow fails it, naming the line", () => {
    const load = `await (await import(${DOOR})).openRules()`;
    const helper = [
      "async function helper(vault: string, ops: { writeSignal(v: string): void }): Promise<void> {",
      "  ops.writeSignal(vault);",
      "}",
      "",
      handleBody(`const rules = ${load}.signals();
await helper(vault, rules);`),
    ].join("\n");
    const refused: ReadonlyArray<{
      readonly form: string;
      readonly files: Record<string, string>;
      readonly line: number;
    }> = [
      { form: "a bound group passed on", files: rulesTree(helper), line: 7 },
      {
        form: "a bound group spread",
        files: rulesTree(
          handleBody(`const rules = ${load}.signals();\nconst copy = { ...rules };`),
        ),
        line: 3,
      },
      {
        form: "a bound handle returned",
        files: rulesTree(handleBody(`const opened = ${load};\nreturn opened;`)),
        line: 3,
      },
      {
        form: "the opener reached through a module the census does not bind",
        files: rulesTree(
          handleBody(`await import(${DOOR}).then((door) => door.openRules().signals());`),
        ),
        line: 2,
      },
      {
        form: "the opener read from the door by a computed key",
        files: rulesTree(
          handleBody(
            `const rules = await (await import(${DOOR}))["openRules"]().signals();\nrules.writeSignal(vault);`,
          ),
        ),
        line: 2,
      },
      {
        form: "a group load chained instead of awaited",
        files: rulesTree(
          handleBody(`(await ${load}.signals()).then((group) => group.writeSignal(vault));`),
        ),
        line: 2,
      },
      {
        form: "a member read by a computed key",
        files: rulesTree(
          handleBody(`const rules = ${load}.signals();\nrules["writeSignal"](vault);`),
        ),
        line: 3,
      },
      {
        form: "a member chain on a bound group",
        files: rulesTree(
          handleBody(`const rules = ${load}.signals();\nrules.writeSignal.call(undefined, vault);`),
        ),
        line: 3,
      },
      {
        form: "an optional member call on a bound group",
        files: rulesTree(
          handleBody(`const rules = ${load}.signals();\nrules.writeSignal?.(vault);`),
        ),
        line: 3,
      },
      {
        form: "a computed member chain on a bound group",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.signals();\nrules.writeSignal["call"](undefined, vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a non-null assertion on a bound group member",
        files: rulesTree(
          handleBody(`const rules = ${load}.signals();\nrules.writeSignal!(vault);`),
        ),
        line: 3,
      },
      {
        form: "a type assertion on a bound group member",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.signals();\n(rules.writeSignal as (v: string) => void)(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a member alias handed to call",
        files: rulesTree(
          handleBody(
            `const { writeSignal: put } = ${load}.signals();\nput.call(undefined, vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a member invocation parenthesis on the next line",
        files: rulesTree(
          handleBody(`const rules = ${load}.signals();\nrules.writeSignal\n  (vault);`),
        ),
        line: 3,
      },
      {
        form: "a loaded group destructured into a rest element",
        files: rulesTree(
          handleBody(`const { ...copy } = ${load}.signals();\ncopy.writeSignal(vault);`),
        ),
        line: 2,
      },
      {
        form: "a loaded group destructured with a default",
        files: rulesTree(
          handleBody(`const { writeSignal = fallback } = ${load}.signals();\nwriteSignal(vault);`),
        ),
        line: 2,
      },
      {
        form: "a two-step member alias called optionally",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.mirror();\nconst { mirrorSignal: send } = rules;\nsend?.(vault);`,
          ),
        ),
        line: 4,
      },
      {
        form: "a non-null assertion on a destructured member alias",
        files: rulesTree(
          handleBody(`const { writeSignal: put } = ${load}.signals();\nput!(vault);`),
        ),
        line: 3,
      },
      {
        form: "a type assertion on a destructured member alias",
        files: rulesTree(
          handleBody(
            `const { writeSignal: put } = ${load}.signals();\n(put as (v: string) => void)(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a destructuring of a chained bound group member",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.signals();\nconst { call: send } = rules.writeSignal.meta;`,
          ),
        ),
        line: 3,
      },
      {
        form: "a destructuring of an asserted bound group member",
        files: rulesTree(
          handleBody(`const rules = ${load}.signals();\nconst { a } = rules.writeSignal as X;`),
        ),
        line: 3,
      },
      {
        form: "a group loaded without a binding",
        files: rulesTree(handleBody(`return ${load}.signals();`)),
        line: 2,
      },
      {
        form: "an opener member written in another shape",
        files: rulesTree(
          handleBody(`const rules = ${load}.mirror();\nrules.mirrorSignal(vault);`),
          { mirrorSignal: '        mirrorSignal: signal["mirrorSignal"],' },
        ),
        line: 16,
      },
      {
        form: "an inline member the opener does not define",
        files: rulesTree(handleBody(`await (await ${load}.signals()).notAMember(vault);`)),
        line: 2,
      },
      {
        form: "a group method taken off a bound handle",
        files: rulesTree(
          handleBody(
            `const opened = ${load};\nconst get = opened.signals;\nconst rules = await get();\nrules.writeSignal(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a bound handle destructured",
        files: rulesTree(
          handleBody(
            `const opened = ${load};\nconst { signals } = opened;\nconst rules = await signals();\nrules.writeSignal(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a bound group destructured into a rest element",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.signals();\nconst { ...copy } = rules;\ncopy.writeSignal(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a bound group chosen by a ternary",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.signals();\nconst ops = vault === "" ? rules : null;\nops?.writeSignal(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "an opener whose handle object literal the census cannot read",
        files: {
          ...rulesTree(handleBody(`const rules = ${load}.mirror();\nrules.mirrorSignal(vault);`), {
            mirrorSignal: '        mirrorSignal: signal["mirrorSignal"],',
          }),
          "src/core/rules/open.ts": rulesOpener({
            mirrorSignal: '        mirrorSignal: signal["mirrorSignal"],',
          })
            .replace("  return {\n    async signals", "  return Object.freeze({\n    async signals")
            .replace("  };\n}\n", "  });\n}\n"),
        },
        line: 1,
      },
      {
        form: "a member the opener does not forward, destructured from a loaded group",
        files: rulesTree(
          handleBody(`const { writeSignal: put } = ${load}.signals();\nput(vault);`),
          { writeSignal: null },
        ),
        line: 2,
      },
      {
        form: "a group whose members the census cannot read, beside a readable one",
        files: {
          ...rulesTree(handleBody(BOUND_SIGNALS)),
          "src/core/rules/open.ts": rulesOpener({ writeSignal: null }).replace(
            "      return {\n        storeSignal: signalState.storeSignal,\n      };",
            '      return Object.freeze({ writeSignal: signal["writeSignal"], storeSignal: signalState.storeSignal });',
          ),
        },
        line: 7,
      },
      {
        form: "a bound group awaited in a ternary's branch",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.signals();\nconst ops = vault === "" ? await rules : null;\nops?.writeSignal(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a bound group destructured with a computed key",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.signals();\nconst { ["writeSignal"]: put } = rules;\nput(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a rest element destructured under a type annotation",
        files: rulesTree(
          handleBody(
            `const rules = ${load}.signals();\nconst { ...copy }: { writeSignal(v: string): void; } = rules;\ncopy.writeSignal(vault);`,
          ),
        ),
        line: 3,
      },
      {
        form: "a member of a bound group read on another line",
        files: rulesTree(
          handleBody(`const rules = ${load}.signals();\nrules\n  .writeSignal(vault);`),
        ),
        line: 3,
      },
    ];
    for (const door of FIXTURE_DOORS) {
      for (const { form, files, line } of refused) {
        let message = "no refusal";
        try {
          scanCensus(tree(treeFor(files, door)));
        } catch (error) {
          message = String((error as Error).message);
        }
        expect([door, form, message]).toEqual([
          door,
          form,
          expect.stringContaining(
            `:${line}: the ${door} opener is used in a form the census does not follow`,
          ),
        ]);
      }
    }
  });

  test("one name bound through the openers of two doors fails the census, naming the line", () => {
    const load = `await (await import(${DOOR})).openRules()`;
    const claimsLoad = asDoor(load, "claims");
    const both = (handlerText: string): Record<string, string> => ({
      ...treeFor(rulesTree(""), "claims"),
      ...rulesTree(handlerText),
    });
    // Two names, one for each door: both are followed.
    const scanned = scanCensus(
      tree(
        both(
          handleBody(
            `const rules = ${load}.signals();\nconst claims = ${claimsLoad}.mirror();\nrules.writeSignal(vault);\nclaims.mirrorSignal(vault);`,
          ),
        ),
      ),
    );
    expect(handlersIn(scanned, SIGNAL_KEY)).toEqual(["handle"]);
    expect(handlersIn(scanned, asDoor(MIRROR_KEY, "claims"))).toEqual(["handle"]);
    expect(handlersIn(scanned, MIRROR_KEY)).toEqual([]);
    // One name for both: a read of it would resolve through one door alone.
    const shared = (first: string, second: string): string =>
      [
        "export async function first(vault: string): Promise<void> {",
        `  const ops = ${first};`,
        "}",
        "export async function second(vault: string): Promise<void> {",
        `  const ops = ${second};`,
        "}",
        "",
      ].join("\n");
    for (const [first, second] of [
      [`${load}.signals()`, `${claimsLoad}.mirror()`],
      [`await import(${DOOR})`, `await import(${asDoor(DOOR, "claims")})`],
    ] as const) {
      expect(() => scanCensus(tree(both(shared(first, second))))).toThrow(
        "src/mcp/handler.ts:5: the claims opener is used in a form the census does not follow: `ops` is bound through the rules opener too",
      );
    }
  });

  test("a policy operation called on the policy a caller passes is the edge of the import it replaces", () => {
    const fixture = tree({
      "src/mcp/handler.ts": handler(["saveByImport", "saveByPort", "saveByRulePort"]),
      "src/core/brain/policy/open.ts": [
        "export interface PolicyLedgerGroup {",
        '  appendRowAt: typeof import("./ledger.ts").appendRow;',
        "}",
        "export interface PolicyScopeGroup {",
        "  listScopeAt:",
        '    typeof import("./scope.ts").listScope;',
        "}",
        "export interface RulePolicyPort {",
        '  readonly appendRow: PolicyLedgerGroup["appendRowAt"];',
        "}",
        'export const loadLedger = () => import("./ledger.ts");',
        "",
      ].join("\n"),
      "src/core/brain/policy/ledger.ts": [
        'import { writeLaneText } from "../../../store/lane-pages.ts";',
        "export function appendRow(vault: string): void {",
        '  writeLaneText(vault, "ledger.md", "row");',
        "}",
        "",
      ].join("\n"),
      "src/core/brain/policy/scope.ts": [
        'import { listLaneFiles } from "../../../store/lane-pages.ts";',
        "export function listScope(vault: string): string[] {",
        '  return listLaneFiles(vault, "scope");',
        "}",
        "",
      ].join("\n"),
      "src/core/save.ts": [
        'import { writeLaneText } from "../store/lane-pages.ts";',
        'import { listScope } from "./brain/policy/scope.ts";',
        "export function saveByImport(vault: string): void {",
        '  if (listScope(vault).length === 0) writeLaneText(vault, "a.md", "x");',
        "}",
        "export function saveByPort(",
        "  vault: string,",
        "  opts: { readonly policy: { listScopeAt(v: string): string[] } },",
        "): void {",
        '  if (opts.policy.listScopeAt(vault).length === 0) writeLaneText(vault, "b.md", "y");',
        "}",
        'export const policyHandle = () => import("./brain/policy/open.ts");',
        "export function saveByRulePort(",
        "  vault: string,",
        "  policy: { appendRow(v: string): void },",
        "): void {",
        "  policy.appendRow(vault);",
        "}",
        "",
      ].join("\n"),
    });
    const scanned = scanCensus(fixture);
    const site = (key: string): CensusSite | undefined => scanned.find((s) => s.key === key);
    // A group member named by its type is the same edge as the static import.
    expect(site("src/core/save.ts::saveByImport::writeLaneText")?.laneReads).toContain(
      "via:listScope@scope.ts",
    );
    expect(site("src/core/save.ts::saveByPort::writeLaneText")?.laneReads).toContain(
      "via:listScope@scope.ts",
    );
    // A member of the rule policy port naming a group member reaches the
    // write behind it, so the handler above the call stays its ancestor.
    expect(site("src/core/brain/policy/ledger.ts::appendRow::writeLaneText")?.handlers).toEqual([
      "handle",
    ]);
  });

  test.each([
    ["notes", "note-walk.ts"],
    ["portability", "sources.ts"],
  ])(
    "a rules or claims operation named by the %s ports is the function its door forwards",
    (module, portFile) => {
      const files = rulesTree(
        [
          `import { saveByPort, passByValue, saveByClaims } from "../core/brain/${module}/save.ts";`,
          "export function handle(vault: string, policy: never): void {",
          "  saveByPort(vault, { policy });",
          "  passByValue(vault, { policy });",
          "  saveByClaims(vault, { policy });",
          "}",
          "",
        ].join("\n"),
      );
      const scan = (ports: string): ReadonlyArray<CensusSite> =>
        scanCensus(
          tree({
            ...files,
            [`src/core/brain/${module}/${portFile}`]: ports,
            [`src/core/brain/${module}/save.ts`]: [
              `import type { SavePolicy } from "./${portFile}";`,
              'import type { RulesSignalsGroup } from "../../rules/index.ts";',
              "export function saveByPort(vault: string, opts: { policy: any }): void {",
              "  opts.policy",
              "    .writeSignal(vault);",
              "}",
              "export function passByValue(vault: string, opts: { policy: any }): void {",
              "  run(vault, { mirror: opts.policy.mirrorSignal });",
              "}",
              "export function saveByClaims(vault: string, opts: { policy: any }): void {",
              "  opts.policy.assignIt(vault);",
              "}",
              'export const later = () => import("../../claims/attributes.ts");',
              "",
            ].join("\n"),
            ...claimsDoor("attributes", "assignIt"),
            "src/core/claims/attributes.ts": [
              'import { writeLaneText } from "../../store/lane-pages.ts";',
              "export function assignIt(vault: string): void {",
              '  writeLaneText(vault, "attr.md", "x");',
              "}",
              "",
            ].join("\n"),
          }),
        );
      const CLAIMS_KEY = "src/core/claims/attributes.ts::assignIt::writeLaneText";
      const named = scan(
        [
          'export type SavePolicy = Pick<RulesSignalsGroup, "writeSignal"> &',
          "  Pick<",
          "    RulesMirrorGroup,",
          '    "mirrorSignal"',
          "  > &",
          '  Pick<ClaimsAttributesGroup, "assignIt">;',
          "",
        ].join("\n"),
      );
      expect(handlersIn(named, SIGNAL_KEY)).toEqual(["handle"]);
      expect(handlersIn(named, MIRROR_KEY)).toEqual(["handle"]);
      expect(handlersIn(named, CLAIMS_KEY)).toEqual(["handle"]);
      // Without the ports the members name nothing, so no handler reaches the writes.
      const unnamed = scan("export type SavePolicy = object;\n");
      expect(handlersIn(unnamed, SIGNAL_KEY)).toEqual([]);
      expect(handlersIn(unnamed, MIRROR_KEY)).toEqual([]);
      expect(handlersIn(unnamed, CLAIMS_KEY)).toEqual([]);
      // A member no door forwards, and a group read in another form, are refused.
      for (const port of [
        'Pick<RulesSignalsGroup, "absent">',
        'Pick<ClaimsAttributesGroup, "absent">',
      ]) {
        expect(() => scan(`export type SavePolicy = ${port};\n`)).toThrow(
          `the ${module} port member "absent" names nothing its door forwards`,
        );
      }
      for (const port of [
        '{ readonly writeSignal: RulesSignalsGroup["writeSignal"] }',
        "Pick<RulesSignalsGroup, SignalMember>",
        "Pick<ClaimsAttributesGroup, ClaimsMember>",
        '{ readonly assignIt: ClaimsAttributesGroup["assignIt"] }',
        'Pick<typeof import("../../claims/index.ts"), "assignIt">',
      ]) {
        expect(() => scan(`export type SavePolicy = ${port};\n`)).toThrow(
          "in a form the census does not follow",
        );
      }
    },
  );

  test("a port member held in a value keeps its edge, and a port named in a comment declares nothing", () => {
    const scan = (
      body: ReadonlyArray<string>,
      after: ReadonlyArray<string> = [],
    ): ReadonlyArray<CensusSite> =>
      scanCensus(
        tree({
          ...rulesTree(
            [
              'import { save } from "../core/brain/notes/save.ts";',
              "export function handle(vault: string, policy: never): void {",
              "  save(vault, { policy });",
              "}",
              "",
            ].join("\n"),
          ),
          "src/core/brain/notes/note-walk.ts": [
            'import type { RulesSignalsGroup } from "../../rules/index.ts";',
            '// Example: Pick<RulesSignalsGroup, "notForwarded">',
            '/** As in `Pick<RulesMirrorGroup, "neitherForwarded">`. */',
            'export type SavePolicy = Pick<RulesSignalsGroup, "writeSignal">;',
            "",
          ].join("\n"),
          "src/core/brain/notes/save.ts": [
            'import type { SavePolicy } from "./note-walk.ts";',
            "export function save(vault: string, opts: { policy: any }): void {",
            ...body,
            "}",
            ...after,
            "",
          ].join("\n"),
        }),
      );
    for (const body of [
      ["  const writer = opts.policy.writeSignal;", "  writer(vault);"],
      ["  const writer =", "    opts.policy", "      .writeSignal;", "  writer(vault);"],
      ["  const writer = vault ? opts.policy.writeSignal : null;", "  writer?.(vault);"],
      ["  const { writeSignal } = opts.policy;", "  writeSignal(vault);"],
      ["  const { writeSignal: writer } = opts.policy;", "  writer(vault);"],
      ["  const { writeSignal }: SavePolicy = opts.policy;", "  writeSignal(vault);"],
    ]) {
      expect(handlersIn(scan(body), SIGNAL_KEY)).toEqual(["handle"]);
    }
    expect(handlersIn(scan(["  void vault;"]), SIGNAL_KEY)).toEqual([]);
    // A value of the module after the function is not one the function reads.
    for (const after of [
      "export const writer = policy.writeSignal;",
      "export const { writeSignal } = policy;",
    ]) {
      expect(handlersIn(scan(["  void vault;"], [after]), SIGNAL_KEY)).toEqual([]);
    }
  });

  test("an operation named by the link graph ports is the function its door forwards", () => {
    const LINKS_KEY = "src/core/brain/link-graph/links.ts::foldLinks::writeLaneText";
    const scan = (port: string): CensusSite[] =>
      scanCensus(
        tree({
          ...rulesTree(
            [
              'import { save } from "../core/save.ts";',
              handleBody(
                [
                  'const rules = await (await import("../core/rules/index.ts")).openRules().signals();',
                  "rules.storeSignal();",
                  'const links = await (await import("../core/brain/link-graph/index.ts")).openLinkGraph().links();',
                  "links.countLinks();",
                  "save(vault, {});",
                ].join("\n"),
              ),
            ].join("\n"),
          ),
          "src/core/save.ts": [
            "export function save(vault: string, policy: Record<string, Function>): void {",
            "  policy.writeSignal(vault);",
            "  policy.mirrorSignal(vault);",
            "  policy.foldLinks(vault);",
            "}",
            "",
          ].join("\n"),
          "src/core/brain/link-graph/index.ts": 'export { openLinkGraph } from "./open.ts";\n',
          "src/core/brain/link-graph/open.ts": [
            "export function openLinkGraph() {",
            "  return {",
            "    async links() {",
            '      const loaded = await import("./links.ts");',
            "      return {",
            "        countLinks: loaded.countLinks,",
            "        foldLinks: loaded.foldLinks,",
            "      };",
            "    },",
            "  };",
            "}",
            "",
          ].join("\n"),
          "src/core/brain/link-graph/links.ts": [
            'import { writeLaneText } from "../../store/lane-pages.ts";',
            port,
            "export function countLinks(): void {}",
            "export function foldLinks(vault: string): void {",
            '  writeLaneText(vault, "links.md", "x");',
            "}",
            "",
          ].join("\n"),
        }),
      );
    const named = scan(
      [
        'export interface LinksPort extends Pick<RulesSignalsGroup, "writeSignal"> {',
        '  readonly mirrorSignal: RulesMirrorGroup["mirrorSignal"];',
        "  readonly foldLinks: typeof foldLinks;",
        "}",
      ].join("\n"),
    );
    for (const key of [SIGNAL_KEY, MIRROR_KEY, LINKS_KEY]) {
      expect([key, handlersIn(named, key)]).toEqual([key, ["handle"]]);
    }
    const unnamed = scan("export type LinksPort = object;");
    for (const key of [SIGNAL_KEY, MIRROR_KEY, LINKS_KEY]) {
      expect([key, handlersIn(unnamed, key)]).toEqual([key, []]);
    }
    expect(() => scan('export type LinksPort = Pick<RulesSignalsGroup, "absent">;')).toThrow(
      'the link graph port member "absent" names nothing its door forwards',
    );
    for (const port of [
      "Pick<RulesSignalsGroup, SignalMember>",
      '{ readonly other: RulesSignalsGroup["writeSignal"] }',
    ]) {
      expect(() => scan(`export type LinksPort = ${port};`)).toThrow(
        "the link graph ports name RulesSignalsGroup in a form the census does not follow",
      );
    }
  });

  test("an operation named by the upkeep ports, on the name operations too, is the function its door forwards", () => {
    const scan = (ports: string, beside: Record<string, string> = {}): CensusSite[] =>
      scanCensus(
        tree({
          ...beside,
          ...rulesTree(
            [
              'import { save } from "../core/upkeep/save.ts";',
              handleBody(
                [
                  'const rules = await (await import("../core/rules/index.ts")).openRules().signals();',
                  "rules.storeSignal();",
                  "save(vault, {});",
                ].join("\n"),
              ),
            ].join("\n"),
          ),
          "src/core/upkeep/ports.ts": ports,
          "src/core/upkeep/save.ts": [
            "export function save(vault: string, opts: { operations: any }): void {",
            "  opts.operations.writeSignal(vault);",
            "  const { mirrorSignal } = opts.operations;",
            "  mirrorSignal(vault);",
            "}",
            "",
          ].join("\n"),
        }),
      );
    const named = scan(
      [
        'export type SavePort = Pick<RulesGroupsOf<"signals">, "writeSignal"> &',
        '  Pick<RulesMirrorGroup, "mirrorSignal">;',
        "",
      ].join("\n"),
    );
    const unnamed = scan("export type SavePort = object;\n");
    for (const key of [SIGNAL_KEY, MIRROR_KEY]) {
      expect([key, handlersIn(named, key)]).toEqual([key, ["handle"]]);
      expect([key, handlersIn(unnamed, key)]).toEqual([key, []]);
    }
    expect(() => scan('export type SavePort = Pick<RulesSignalsGroup, "absent">;\n')).toThrow(
      'the upkeep port member "absent" names nothing its door forwards',
    );
    // A whole group is read from its declaration in the opener; one it does not hold is refused.
    expect(() => scan("export type SavePort = RulesAbsentGroup;\n")).toThrow(
      "the opener of rules declares RulesAbsentGroup in a form the census does not follow",
    );
    expect(() => scan('export type SavePort = RulesGroupsOf<"signals" | "mirror">;\n')).toThrow(
      "the upkeep ports name RulesGroupsOf in a form the census does not follow",
    );
    // A port declared beside its operation counts as one of `ports.ts` does.
    const beside = scan("export type SavePort = object;\n", {
      "src/core/upkeep/hygiene/port.ts":
        'export type NearPort = Pick<RulesSignalsGroup, "writeSignal">;\n',
    });
    expect(handlersIn(beside, SIGNAL_KEY)).toEqual(["handle"]);
    expect(handlersIn(beside, MIRROR_KEY)).toEqual([]);
  });

  test("a port member that names a wrapped group member is an edge, and one that resolves to nothing is refused", () => {
    const GROUP_ALIAS = 'readonly appendRow: PolicyLedgerGroup["appendRowAt"];';
    const portTree = (groupMember: string, portMember = GROUP_ALIAS): ReturnType<typeof tree> =>
      tree({
        "src/mcp/handler.ts": handler(["saveByRulePort"]),
        "src/core/brain/policy/open.ts": [
          "export interface PolicyLedgerGroup {",
          "  appendRowAt: (",
          "    vault: string,",
          `  ) => ${groupMember};`,
          "}",
          "export interface RulePolicyPort {",
          `  ${portMember}`,
          "}",
          'export const loadLedger = () => import("./ledger.ts");',
          "",
        ].join("\n"),
        "src/core/brain/policy/ledger.ts": [
          'import { writeLaneText } from "../../../store/lane-pages.ts";',
          "export function appendRow(vault: string): void {",
          '  writeLaneText(vault, "ledger.md", "row");',
          "}",
          "",
        ].join("\n"),
        "src/core/save.ts": [
          'export const policyHandle = () => import("./brain/policy/open.ts");',
          "export function saveByRulePort(",
          "  vault: string,",
          "  policy: { appendRow(v: string): void },",
          "): void {",
          "  policy.appendRow(vault);",
          "}",
          "",
        ].join("\n"),
      });
    const WRAPPED = 'ReturnType<typeof import("./ledger.ts").appendRow>';
    const wrapped = scanCensus(portTree(WRAPPED));
    expect(
      wrapped.find((s) => s.key === "src/core/brain/policy/ledger.ts::appendRow::writeLaneText")
        ?.handlers,
    ).toEqual(["handle"]);
    expect(() => scanCensus(portTree("void"))).toThrow("names no function the census can follow");
    for (const inline of [
      "readonly appendRow: (vault: string) => void;",
      "appendRow(vault: string): void;",
    ]) {
      expect(() => scanCensus(portTree(WRAPPED, inline))).toThrow(
        "names no function the census can follow",
      );
    }
  });

  test("a function passed as a value is followed, and a primitive passed as a value is a call", () => {
    const fixture = tree({
      "src/mcp/handler.ts": handler(["run", "sweep"]),
      "src/core/save.ts": [
        'import { unlinkSync } from "node:fs";',
        'import { writeLaneText } from "../store/lane-pages.ts";',
        "function writeIt(vault: string): void {",
        '  writeLaneText(vault, "a.md", "x");',
        "}",
        "function withLock(vault: string, body: (vault: string) => void): void {",
        "  body(vault);",
        "}",
        "function orphan(vault: string): void {",
        '  writeLaneText(vault, "c.md", "z");',
        "}",
        "export function run(vault: string): void {",
        "  withLock(vault, writeIt);",
        "}",
        "export function sweep(vault: string): void {",
        "  [vault].forEach(unlinkSync);",
        "}",
        "",
      ].join("\n"),
    });
    const scanned = scanCensus(fixture);
    const site = (key: string): CensusSite | undefined => scanned.find((s) => s.key === key);
    expect(site("src/core/save.ts::writeIt::writeLaneText")?.handlers).toEqual(["handle"]);
    expect(site("src/core/save.ts::sweep::unlinkSync")?.handlers).toEqual(["handle"]);
    // The function nothing calls or passes stays a row with no handler above it.
    expect(site("src/core/save.ts::orphan::writeLaneText")?.handlers).toEqual([]);
    const header = "# Rows with no handler ancestor (reviewed by hand): 1\n";
    expect(noHandlerHeaderDefects(header, scanned)).toEqual([]);
    expect(noHandlerHeaderDefects(header.replace(": 1", ": 2"), scanned)).toEqual([
      "header says 2 rows with no handler ancestor, found 1",
    ]);
  });
});
