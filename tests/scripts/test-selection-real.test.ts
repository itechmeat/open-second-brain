/**
 * Task 1.6 of the affected-tests change: the mandatory real-tree gate.
 *
 * Every case runs the production selector (inventory, parser, resolver,
 * preload reader, operation analysis, classification and plan builder)
 * over an isolated clone of this repository's committed tree, with
 * synthetic change records at the input boundary or a committed overlay
 * for new paths. Each case prints its decision and exact counts before
 * any assertion. The assertions are a pure function of the result, so the
 * negative controls run them against mutated results and must see them
 * fail.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

import { buildPlan, declaredBaselinePaths } from "../../scripts/test-selection/build.ts";
import type { ChangeRecord } from "../../scripts/test-selection/classify.ts";
import { readCheckout, gitIn } from "../../scripts/test-selection/inputs.ts";
import type { Plan } from "../../scripts/test-selection/plan.ts";
import { loadUniverse, Reach } from "../../scripts/test-selection/universe.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(120_000);

const mint = tempDirs();
const REPO = join(import.meta.dir, "..", "..");
const IDENTITY = [
  "-c",
  "user.name=fixture",
  "-c",
  "user.email=fixture@example.invalid",
  "-c",
  "core.autocrlf=false",
  "-c",
  "commit.gpgsign=false",
];
/** The directory of real source files the relocation cases move, and where to. */
const MOVED_FROM = "src/mcp/brain";
const MOVED_TO = "src/brain-tools";
const BASELINE = "docs/boundaries/baseline.json";
/**
 * The strict upper bound of an isolated test edit, as a share of the
 * inventory. Such an edit also selects every test whose reach the selector
 * cannot bound for a test change: tests that read the whole tree, and the
 * protocol verification tests, which launch pinned tools and worker
 * programs the selector cannot bound. Each protocol of tier 2 adds such
 * tests, so the share stands above that floor with room for a few more.
 */
const TEST_EDIT_BELOW: readonly [number, number] = [12, 100];
/**
 * The strict upper bound of an edit of one source file the program loads, as a
 * share of the inventory. Such an edit selects every test that starts the
 * program or the server, and those grow with the features. The bound shows a
 * jump, not that growth, so it stands a few hundredths above the present share.
 */
const SOURCE_EDIT_BELOW: readonly [number, number] = [63, 100];
/** Readers of `docs/` that a document change beside code reaches, whichever document it is. */
const DOCS_READERS = [
  "tests/docs/behaviour-break-disclosure.test.ts",
  "tests/docs/updating-restart.test.ts",
];

/**
 * One test of each group that reaches a bounded part of the tree: a
 * compiler program over `src/`, a traced load, a dead child process, a
 * module of `scripts/` whose main code starts a program, a fresh process
 * and a fixed fixture command. The cases below select each by its own files.
 */
const BOUNDED = [
  "tests/contract/rules-door.test.ts",
  "tests/cli/dream-routes.test.ts",
  "tests/mcp/notes-caller-routes.test.ts",
  "tests/core/search/build-progress.test.ts",
  "tests/scripts/boundaries-levels.test.ts",
  "tests/core/store/fresh-switch.test.ts",
  "tests/core/pulse/trigger-dispatch.test.ts",
];

let root: string;
let head: string;
let inventory: string[];

function git(args: ReadonlyArray<string>, cwd = root): string {
  const proc = Bun.spawnSync(["git", ...IDENTITY, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${proc.stderr.toString()}`);
  return proc.stdout.toString();
}

/** Independent discovery: every `*.test.ts` file below `tests/`, walked without the selector. */
function discoverTests(dir: string, rel = "tests"): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(dir, ...rel.split("/")), { withFileTypes: true })) {
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...discoverTests(dir, path));
    else if (entry.isFile() && entry.name.endsWith(".test.ts")) out.push(path);
  }
  return out;
}

/** Every `from "..."` specifier of an inventory file, read once for all suffix queries. */
const fileSpecifiers = new Map<string, ReadonlyArray<string>>();

function specifiersOf(path: string): ReadonlyArray<string> {
  let specifiers = fileSpecifiers.get(path);
  if (specifiers === undefined) {
    const text = readFileSync(join(root, ...path.split("/")), "utf8");
    specifiers = [...text.matchAll(/from\s+["']([^"']*)["']/g)].map((match) => match[1]!);
    fileSpecifiers.set(path, specifiers);
  }
  return specifiers;
}

/** Tests whose text imports a module whose path ends with `suffix` (independent of the selector's parser). */
function textImporters(suffix: string): string[] {
  return inventory.filter((path) =>
    specifiersOf(path).some((specifier) => specifier.endsWith(suffix)),
  );
}

interface Result {
  readonly mode: Plan["mode"];
  readonly selected: ReadonlyArray<string>;
  readonly inventory: number;
  readonly shared: ReadonlyArray<string> | null;
  readonly python: boolean;
  readonly reasons: ReadonlyArray<{ code: string; path?: string }>;
}

interface Expectation {
  readonly mode: Plan["mode"];
  readonly includes?: () => ReadonlyArray<string>;
  readonly excludes?: () => ReadonlyArray<string>;
  /** Strict upper bound as numerator/denominator of the inventory: selected * den < inventory * num. */
  readonly below?: readonly [number, number];
  readonly python?: boolean;
  readonly allShared?: boolean;
  readonly reason?: string;
  readonly superset?: () => ReadonlyArray<string>;
}

/** Every violated assertion of one case; empty when the result passes. */
function violations(expectation: Expectation, result: Result): string[] {
  const out: string[] = [];
  if (result.inventory !== inventory.length)
    out.push(
      `inventory ${result.inventory} is not the independently discovered ${inventory.length}`,
    );
  if (
    result.selected.length > result.inventory ||
    new Set(result.selected).size !== result.selected.length
  )
    out.push("impossible selected count");
  if (result.mode !== expectation.mode) out.push(`mode ${result.mode}, wanted ${expectation.mode}`);
  if (expectation.mode === "affected") {
    if (result.selected.length === 0) out.push("an empty selection");
    if (result.selected.length >= result.inventory) out.push("not a proper subset");
  }
  if (expectation.mode === "none" && result.selected.length !== 0)
    out.push("a none result selects tests");
  if (expectation.mode === "full" && result.selected.length !== result.inventory)
    out.push("a full result is not the inventory");
  for (const path of expectation.includes?.() ?? [])
    if (!result.selected.includes(path)) out.push(`missing required consumer ${path}`);
  for (const path of expectation.excludes?.() ?? [])
    if (result.selected.includes(path)) out.push(`selected independent test ${path}`);
  for (const path of expectation.superset?.() ?? [])
    if (!result.selected.includes(path)) out.push(`lost a contribution ${path}`);
  if (expectation.below !== undefined) {
    const [num, den] = expectation.below;
    if (!(result.selected.length * den < result.inventory * num))
      out.push(`${result.selected.length} of ${result.inventory} is not below ${num}/${den}`);
  }
  if (expectation.python !== undefined && result.python !== expectation.python)
    out.push(`Python ${result.python}`);
  if (expectation.allShared === true) {
    const mcp = inventory.filter((path) => path.startsWith("tests/mcp/"));
    if (result.shared === null || result.shared.length !== mcp.length)
      out.push("not every shared MCP test");
  }
  if (
    expectation.reason !== undefined &&
    !result.reasons.some((r) => r.code === expectation.reason)
  )
    out.push(`no ${expectation.reason} reason`);
  return out;
}

function report(name: string, result: Result): void {
  const pct = ((result.selected.length * 100) / result.inventory).toFixed(4);
  const reasons = result.reasons.map((r) => [r.code, r.path].filter(Boolean).join(" ")).join(", ");
  console.log(
    `real-tree case: ${name} | mode ${result.mode} | selected ${result.selected.length} | inventory ${result.inventory} | ${pct} % | shared MCP ${result.shared === null ? "all" : result.shared.length} | Python ${result.python} | reasons ${reasons}`,
  );
}

function resultOf(plan: Plan): Result {
  return {
    mode: plan.mode,
    selected: plan.selected,
    inventory: plan.inventory.count,
    shared: plan.mcpShared.files,
    python: plan.python.run,
    reasons: plan.reasons,
  };
}

function recordsAt(paths: string[]): ChangeRecord[] {
  const tree = readCheckout(gitIn(root), head).tree;
  return paths.map((path) => ({ status: "M", path, mode: tree.get(path) ?? "100644" }));
}

function selectRecords(
  paths: string[],
  baselinePaths: ReadonlySet<string> = new Set([BASELINE]),
): Result {
  return resultOf(
    buildPlan({
      root,
      head,
      base: head,
      forced: [],
      records: recordsAt(paths),
      baselinePaths,
    }).plan,
  );
}

/** Commit an overlay on a branch from the clone's head, select that commit, and return to the head. */
function selectOverlay(
  name: string,
  overlay: () => Record<string, string | null>,
  from = head,
): Result {
  git(["checkout", "-q", "-B", name, from]);
  for (const [path, text] of Object.entries(overlay())) {
    const full = join(root, ...path.split("/"));
    if (text === null) {
      git(["rm", "-q", path]);
    } else {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
  }
  git(["add", "-A"]);
  git(["commit", "-q", "-m", name]);
  const tip = git(["rev-parse", "HEAD"]).trim();
  try {
    return resultOf(
      buildPlan({ root, head: tip, base: from, forced: [], baselinePaths: new Set([BASELINE]) })
        .plan,
    );
  } finally {
    git(["checkout", "-q", "--detach", head]);
  }
}

/** The relocation of `files` under `MOVED_FROM` to `MOVED_TO`: new files with adjusted specifiers and forwarding shims. */
function relocation(files: string[]): Record<string, string | null> {
  const moved = new Map(files.map((path) => [path, `${MOVED_TO}${path.slice(MOVED_FROM.length)}`]));
  const overlay: Record<string, string | null> = {};
  for (const [from, to] of moved) {
    const text = readFileSync(join(root, ...from.split("/")), "utf8");
    overlay[to] = text.replace(
      /((?:from|import)\s*\(?\s*["'])(\.\.?\/[^"']+)(["'])/g,
      (_m, pre: string, spec: string, post: string) => {
        const target = posix.normalize(posix.join(posix.dirname(from), spec));
        const finalTarget = moved.get(target) ?? target;
        let rel = posix.relative(posix.dirname(to), finalTarget);
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return `${pre}${rel}${post}`;
      },
    );
    let shimTarget = posix.relative(posix.dirname(from), to);
    if (!shimTarget.startsWith(".")) shimTarget = `./${shimTarget}`;
    overlay[from] =
      `// relocation-shim: remove when every importer reaches ${MOVED_TO}\nexport * from "${shimTarget}";\n`;
  }
  overlay[`${MOVED_TO}/module.json`] =
    `${JSON.stringify({ name: "brain-tools", door: "index.ts" }, null, 2)}\n`;
  const catalogue = JSON.parse(
    readFileSync(join(root, "docs", "module-catalogue.json"), "utf8"),
  ) as Record<string, unknown>;
  overlay["docs/module-catalogue.json"] =
    `${JSON.stringify({ ...catalogue, relocated: [MOVED_TO] }, null, 2)}\n`;
  overlay[BASELINE] = '{"breaches":[]}\n';
  overlay["docs/module-conventions.md"] =
    `${readFileSync(join(root, "docs", "module-conventions.md"), "utf8")}\n`;
  return overlay;
}

/** Real source files under `MOVED_FROM`, in code unit order. */
function relocatable(): string[] {
  return git(["ls-files", MOVED_FROM])
    .split("\n")
    .filter((path) => path.endsWith(".ts") && !path.endsWith(".d.ts"))
    .toSorted();
}

const CASES: Array<[string, () => Result, Expectation]> = [];

beforeAll(() => {
  root = join(mint("o2b-real-tree-"), "tree");
  Bun.spawnSync([
    "git",
    "clone",
    "-q",
    "--no-hardlinks",
    "--depth",
    "1",
    `file://${REPO.replaceAll("\\", "/")}`,
    root,
  ]);
  head = git(["rev-parse", "HEAD"]).trim();
  git(["checkout", "-q", "--detach", head]);
  inventory = discoverTests(root).toSorted();
});

const affected = (includes: () => string[], extra: Partial<Expectation> = {}): Expectation => ({
  mode: "affected",
  includes,
  ...extra,
});

CASES.push(
  [
    "M tests/core/math.test.ts",
    () => selectRecords(["tests/core/math.test.ts"]),
    affected(() => ["tests/core/math.test.ts"], {
      below: TEST_EDIT_BELOW,
      excludes: () => BOUNDED,
      python: false,
    }),
  ],
  [
    "M src/openclaw/identity-reminder.ts",
    () => selectRecords(["src/openclaw/identity-reminder.ts"]),
    affected(
      () => [
        "tests/core/identity-reminder.test.ts",
        "tests/core/board/capture-health.test.ts",
        "tests/contract/startup-smoke.test.ts",
        ...textImporters("/openclaw/identity-reminder.ts"),
      ],
      {
        below: SOURCE_EDIT_BELOW,
        excludes: () => ["tests/core/math.test.ts"],
      },
    ),
  ],
  [
    "M src/cli/store-shard.ts",
    () => selectRecords(["src/cli/store-shard.ts"]),
    affected(
      () => [
        "tests/cli/store-shard.test.ts",
        "tests/contract/startup-smoke.test.ts",
        ...textImporters("/cli/store-shard.ts"),
        // A compiler program over `src/` reads every file there.
        ...textImporters("/helpers/source-program.ts"),
      ],
      { below: SOURCE_EDIT_BELOW },
    ),
  ],
  [
    "M src/openclaw/identity-reminder.ts and M README.md",
    () => selectRecords(["src/openclaw/identity-reminder.ts", "README.md"]),
    affected(
      () => [
        "tests/core/identity-reminder.test.ts",
        "tests/core/board/capture-health.test.ts",
        ...DOCS_READERS,
      ],
      { superset: () => [...selectRecords(["src/openclaw/identity-reminder.ts"]).selected] },
    ),
  ],
  [
    "M src/openclaw/identity-reminder.ts and M OpenSpec Markdown",
    () => selectRecords(["src/openclaw/identity-reminder.ts", "openspec/project.md"]),
    affected(() => ["tests/core/identity-reminder.test.ts", ...DOCS_READERS], {
      superset: () => [...selectRecords(["src/openclaw/identity-reminder.ts"]).selected],
    }),
  ],
  [
    "M tests/helpers/cli-timeout.ts",
    () => selectRecords(["tests/helpers/cli-timeout.ts"]),
    affected(() => [
      "tests/contract/startup-smoke.test.ts",
      ...textImporters("/helpers/cli-timeout.ts"),
    ]),
  ],
  [
    "M tests/helpers/route-load-trace.ts",
    () => selectRecords(["tests/helpers/route-load-trace.ts"]),
    affected(() => textImporters("/helpers/route-load-trace.ts")),
  ],
  [
    "M tests/helpers/fresh-process.ts",
    () => selectRecords(["tests/helpers/fresh-process.ts"]),
    affected(() => textImporters("/helpers/fresh-process.ts")),
  ],
  // A file a child process starts with, or a fixture, runs everything.
  ...[
    "tests/helpers/route-trace-preload.ts",
    "tests/helpers/fresh-process-main.ts",
    "tests/core/pulse/fixtures/trigger-command.ts",
    "tests/core/brain/git/fixtures/child-module.ts",
  ].map((path): [string, () => Result, Expectation] => [
    `M ${path}`,
    () => selectRecords([path]),
    { mode: "full", includes: () => BOUNDED },
  ]),
  [
    "M src/core/search/build-progress.ts",
    () => selectRecords(["src/core/search/build-progress.ts"]),
    affected(() => [
      "tests/core/search/build-progress.test.ts",
      ...textImporters("/search/build-progress.ts"),
    ]),
  ],
  [
    "M scripts/pack-manifest.ts",
    () => selectRecords(["scripts/pack-manifest.ts"]),
    { mode: "full", includes: () => ["tests/scripts/boundaries-levels.test.ts"] },
  ],
  [
    "M tests/core/version.test.ts",
    () => selectRecords(["tests/core/version.test.ts"]),
    affected(() => ["tests/core/version.test.ts"]),
  ],
  [
    "M tests/helpers/shared-mode-preload.ts",
    () => selectRecords(["tests/helpers/shared-mode-preload.ts"]),
    affected(() => [], { allShared: true }),
  ],
  [
    "M docs/module-catalogue.json",
    () => selectRecords(["docs/module-catalogue.json"]),
    affected(() => [
      ...textImporters("/boundaries/graph.ts"),
      ...inventory.filter((p) =>
        readFileSync(join(root, ...p.split("/")), "utf8").includes("module-catalogue.json"),
      ),
    ]),
  ],
  [
    "M boundaries/callers/cli.txt",
    () => {
      const path = "boundaries/callers/cli.txt";
      return selectRecords([path], declaredBaselinePaths(new Map([[path, "100644"]])));
    },
    affected(() => textImporters("/boundaries/graph.ts")),
  ],
  [
    "R3 step one, one file",
    () => selectOverlay("relocate-one", () => relocation(relocatable().slice(0, 1))),
    affected(() => textImporters(relocatable()[0]!.slice("src".length))),
  ],
  [
    "R3 step one, 70 to 90 files",
    () => {
      const files = relocatable();
      console.log(
        `relocation: ${files.length} source files moved from ${MOVED_FROM} to ${MOVED_TO}: ${files.join(", ")}`,
      );
      expect(files.length).toBeGreaterThanOrEqual(70);
      expect(files.length).toBeLessThanOrEqual(90);
      return selectOverlay("relocate-all", () => relocation(files));
    },
    affected(() => [
      ...new Set(relocatable().flatMap((path) => textImporters(path.slice("src".length)))),
    ]),
  ],
  [
    "R3 step two, importers rewritten",
    () => {
      git(["checkout", "-q", "-B", "relocate-step-one", head]);
      const overlay = relocation(relocatable());
      for (const [path, text] of Object.entries(overlay)) {
        mkdirSync(dirname(join(root, ...path.split("/"))), { recursive: true });
        writeFileSync(join(root, ...path.split("/")), text!);
      }
      git(["add", "-A"]);
      git(["commit", "-q", "-m", "step one"]);
      const stepOne = git(["rev-parse", "HEAD"]).trim();
      git(["checkout", "-q", "--detach", head]);
      const rewrites = (): Record<string, string | null> => {
        git(["checkout", "-q", stepOne]);
        const out: Record<string, string | null> = {};
        for (const path of git(["ls-files", "src"])
          .split("\n")
          .filter(
            (p) =>
              p.endsWith(".ts") && !p.startsWith(`${MOVED_FROM}/`) && !p.startsWith(`${MOVED_TO}/`),
          )) {
          const text = readFileSync(join(root, ...path.split("/")), "utf8");
          const next = text.replace(
            /((?:from|import)\s*\(?\s*["'])(\.\.?\/[^"']+)(["'])/g,
            (m, pre: string, spec: string, post: string) => {
              const target = posix.normalize(posix.join(posix.dirname(path), spec));
              if (!target.startsWith(`${MOVED_FROM}/`)) return m;
              let rel = posix.relative(
                posix.dirname(path),
                `${MOVED_TO}${target.slice(MOVED_FROM.length)}`,
              );
              if (!rel.startsWith(".")) rel = `./${rel}`;
              return `${pre}${rel}${post}`;
            },
          );
          if (next !== text) out[path] = next;
        }
        return out;
      };
      return selectOverlay("relocate-step-two", rewrites, stepOne);
    },
    affected(() => []),
  ],
  [
    "R3 step three, a shim deleted",
    () => selectOverlay("relocate-step-three", () => ({ [relocatable()[0]!]: null })),
    { mode: "full", reason: "removal" },
  ],
  ["M README.md alone", () => selectRecords(["README.md"]), { mode: "none" }],
  ["M OpenSpec Markdown alone", () => selectRecords(["openspec/project.md"]), { mode: "none" }],
  ["M package.json", () => selectRecords(["package.json"]), { mode: "full", reason: "manifest" }],
  [
    "M src/core/version.ts",
    () => selectRecords(["src/core/version.ts"]),
    { mode: "full", reason: "version" },
  ],
  [
    "M tests/setup.ts",
    () => selectRecords(["tests/setup.ts"]),
    { mode: "full", reason: "common-preload" },
  ],
  [
    "M tests/contract/startup-smoke-child.ts",
    () => selectRecords(["tests/contract/startup-smoke-child.ts"]),
    { mode: "full", reason: "child-entry" },
  ],
  [
    "M tests/core/maintenance/fixtures/ensure-start-child.ts",
    () => selectRecords(["tests/core/maintenance/fixtures/ensure-start-child.ts"]),
    { mode: "full", reason: "fixture" },
  ],
);

const results = new Map<string, Result>();

describe("the real tree", () => {
  test("the inventory is the independently discovered runner population of this tree", () => {
    expect(inventory.length).toBeGreaterThan(2000);
    const tracked = git(["ls-files", "tests"])
      .split("\n")
      .filter((p) => p.endsWith(".test.ts"))
      .toSorted();
    expect(tracked).toEqual(inventory);
  });

  test("the common preload closure holds neither the shared server nor the modules of the spelled-out constants", () => {
    const tree = readCheckout(gitIn(root), head).tree;
    const reach = new Reach(loadUniverse(root, tree), tree, ["tests/setup.ts"]);
    for (const path of [
      "src/mcp/server.ts",
      "tests/helpers/shared-mode.ts",
      "src/core/brain/text/neutralize-markdown.ts",
      "tests/helpers/test-store.ts",
      "tests/helpers/test-vault.ts",
    ]) {
      expect(reach.closure(path).has(0)).toBe(false);
    }
  });

  test.each(CASES)("%s", (name, run, expectation) => {
    const result = run();
    results.set(name, result);
    report(name, result);
    expect(violations(expectation, result)).toEqual([]);
  });
});

describe("negative controls against the same assertions", () => {
  const real = (name: string): Result => {
    const found = results.get(name);
    if (found === undefined) throw new Error(`case ${name} did not run`);
    return found;
  };
  const expectationOf = (name: string): Expectation => CASES.find(([n]) => n === name)![2];

  test("every case was exercised", () => {
    expect([...results.keys()].toSorted()).toEqual(CASES.map(([name]) => name).toSorted());
  });

  test("a selector answering full for every non-document case fails", () => {
    for (const [name, , expectation] of CASES) {
      if (expectation.mode !== "affected") continue;
      const all = { ...real(name), mode: "full" as const, selected: inventory };
      expect(violations(expectation, all).length).toBeGreaterThan(0);
    }
  });

  test.each([
    ["the whole inventory as affected", (r: Result) => ({ ...r, selected: inventory })],
    ["an empty selection", (r: Result) => ({ ...r, selected: [] })],
    [
      "a missing required consumer",
      (r: Result) => ({
        ...r,
        selected: r.selected.filter((p) => p !== "tests/core/math.test.ts"),
      }),
    ],
  ])("%s fails for the isolated test edit", (_name, mutate) => {
    const name = "M tests/core/math.test.ts";
    expect(violations(expectationOf(name), mutate(real(name)))).not.toEqual([]);
  });

  test("a count at either stated limit fails", () => {
    const [num, den] = TEST_EDIT_BELOW;
    const limit = Math.ceil((inventory.length * num) / den);
    const math = expectationOf("M tests/core/math.test.ts");
    const atLimit = {
      ...real("M tests/core/math.test.ts"),
      selected: [
        "tests/core/math.test.ts",
        ...inventory.filter((p) => p !== "tests/core/math.test.ts").slice(0, limit - 1),
      ],
    };
    expect(atLimit.selected.length * den).toBeGreaterThanOrEqual(inventory.length * num);
    expect(violations(math, atLimit)).not.toEqual([]);
    const [sourceNum, sourceDen] = SOURCE_EDIT_BELOW;
    const sourceLimit = Math.ceil((inventory.length * sourceNum) / sourceDen);
    const source = expectationOf("M src/openclaw/identity-reminder.ts");
    const base = real("M src/openclaw/identity-reminder.ts");
    const atSourceLimit = {
      ...base,
      selected: [...new Set([...base.selected, ...inventory])].slice(0, sourceLimit),
    };
    const padded = {
      ...atSourceLimit,
      selected: [
        ...new Set([...base.selected, ...inventory.filter((p) => !base.selected.includes(p))]),
      ].slice(0, Math.max(sourceLimit, base.selected.length)),
    };
    expect(padded.selected.length * sourceDen).toBeGreaterThanOrEqual(inventory.length * sourceNum);
    expect(violations(source, padded)).not.toEqual([]);
  });

  test("a reduced synthetic tree cannot pass", () => {
    const reduced = {
      ...real("M tests/core/math.test.ts"),
      inventory: 3,
      selected: ["tests/core/math.test.ts"],
    };
    expect(violations(expectationOf("M tests/core/math.test.ts"), reduced)).not.toEqual([]);
  });
});
