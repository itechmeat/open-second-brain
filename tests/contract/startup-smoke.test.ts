/**
 * The start-up smoke test (openspec change `startup-smoke`).
 *
 * One fresh process loads the entry module of the command line and then
 * every source module under `src/`, builds the tool table of every scope
 * and the command manifest, and reports one line. A module that throws,
 * ends the process or prints while it is being loaded fails this file by
 * name. The modules are listed from the file system at run time, so a new
 * or relocated file is covered without an edit here.
 *
 * The exclusion list is proven against an independent, case-exact
 * inventory before the child is started on the real tree, so a wrong list
 * can never load the bootstrap entry file and run the product. The cases
 * that prove this file can fail use synthetic values and small trees in
 * temporary directories, never a tracked file.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  APPROVED_ENTRY_PATHS,
  ENTRY_EVIDENCE,
  OUTPUT_BESIDE,
  OUTPUT_EMPTY,
  REGISTRY_IMPORT_FAILED,
  REGISTRY_NO_HANDLER,
  REGISTRY_NO_TOOL,
  REGISTRY_THREW,
  SMOKE_ABORT_PREFIX,
  SMOKE_ENTRY,
  SMOKE_EXCLUSIONS,
  SMOKE_REGISTRIES_FLAG,
  SMOKE_REPORT_PREFIX,
  type SmokeExclusion,
  type SmokeOutput,
  type SmokeReport,
  digestSmokeModules,
  orderSmokeModules,
  parseSmokeOutput,
  scanSmokeTree,
  validateSmokeExclusions,
} from "./startup-smoke-child.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();

/** Writes `files` (relative path to text) under `root`. */
function writeTree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, text);
  }
}

const BOOTSTRAP = "src/cli/deps-bootstrap.ts";
const OPENCLAW_ENTRY = "src/openclaw/index.ts";
const ORDINARY = "src/core/ordinary.ts";
const SYNTHETIC_INVENTORY = [BOOTSTRAP, ORDINARY, OPENCLAW_ENTRY] as const;
const LONG_REASON = "A reason long enough to pass the length rule of the check.";
const BOOTSTRAP_TEXT = `await install();\nawait ${ENTRY_EVIDENCE}.slice(2));\n`;
const OPENCLAW_TEXT = `import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";\n`;
const SYNTHETIC_DEPENDENCIES = ["installed-sdk"] as const;

/** `validateSmokeExclusions` on the synthetic inventory with the given texts. */
function checkExclusions(
  exclusions: Readonly<Record<string, SmokeExclusion>>,
  texts: Readonly<Record<string, string>> = {},
): string[] {
  return validateSmokeExclusions({
    exclusions,
    inventory: SYNTHETIC_INVENTORY,
    readText: (path) => texts[path] ?? "",
    dependencyNames: SYNTHETIC_DEPENDENCIES,
  });
}

const entry = (reason: string = LONG_REASON): SmokeExclusion => ({ kind: "entry", reason });
const hostSdk = (pkg: string): SmokeExclusion => ({
  kind: "host-sdk",
  reason: LONG_REASON,
  package: pkg,
});

describe("the exclusion check", () => {
  const rows: ReadonlyArray<{
    readonly title: string;
    readonly key: string;
    readonly exclusion: SmokeExclusion;
    readonly texts?: Readonly<Record<string, string>>;
    readonly problem: string;
  }> = [
    {
      title: "a key that is not in the inventory",
      key: "src/core/missing.ts",
      exclusion: entry(),
      problem: "not a file of the tree",
    },
    {
      title: "a key that differs from the file by letter case",
      key: "src/cli/Deps-Bootstrap.ts",
      exclusion: entry(),
      problem: "not a file of the tree",
    },
    {
      title: "a reason of ten characters",
      key: BOOTSTRAP,
      exclusion: entry("ten chars."),
      texts: { [BOOTSTRAP]: BOOTSTRAP_TEXT },
      problem: "reason too short",
    },
    {
      title: "an entry key that is not an approved entry path",
      key: ORDINARY,
      exclusion: entry(),
      texts: { [ORDINARY]: BOOTSTRAP_TEXT },
      problem: "not an approved entry path",
    },
    {
      title: "an approved entry key without the evidence",
      key: BOOTSTRAP,
      exclusion: entry(),
      texts: { [BOOTSTRAP]: "export const quiet = 1;\n" },
      problem: "no evidence that it runs a program",
    },
    {
      title: "an approved entry key whose file is guarded",
      key: BOOTSTRAP,
      exclusion: entry(),
      texts: { [BOOTSTRAP]: `if (import.meta.main) {\n${BOOTSTRAP_TEXT}}\n` },
      problem: "guarded",
    },
    {
      title: "a host-sdk entry without a package",
      key: OPENCLAW_ENTRY,
      exclusion: hostSdk(""),
      texts: { [OPENCLAW_ENTRY]: OPENCLAW_TEXT },
      problem: "package not named",
    },
    {
      title: "a host-sdk entry whose package is installed",
      key: OPENCLAW_ENTRY,
      exclusion: hostSdk(SYNTHETIC_DEPENDENCIES[0]),
      texts: { [OPENCLAW_ENTRY]: `import { x } from "${SYNTHETIC_DEPENDENCIES[0]}";\n` },
      problem: "package is installed",
    },
    {
      title: "a host-sdk entry whose file imports only a package with a similar name",
      key: OPENCLAW_ENTRY,
      exclusion: hostSdk("openclaw"),
      texts: { [OPENCLAW_ENTRY]: `import { x } from "openclaw-extra/x";\n` },
      problem: "no import of that package",
    },
  ];

  for (const row of rows) {
    test(`reports ${row.title}`, () => {
      const problems = checkExclusions({ [row.key]: row.exclusion }, row.texts);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(row.key);
      expect(problems[0]).toContain(row.problem);
    });
  }

  test("accepts both kinds of entry with texts that carry their evidence", () => {
    const problems = checkExclusions(
      { [BOOTSTRAP]: entry(), ...SMOKE_EXCLUSIONS },
      { [BOOTSTRAP]: BOOTSTRAP_TEXT, [OPENCLAW_ENTRY]: OPENCLAW_TEXT },
    );
    expect(problems).toEqual([]);
  });

  test("accepts an empty map", () => {
    expect(checkExclusions({})).toEqual([]);
  });

  test("reports an unguarded approved entry file that no exclusion names", () => {
    const problems = checkExclusions(
      { [OPENCLAW_ENTRY]: hostSdk("openclaw") },
      { [BOOTSTRAP]: BOOTSTRAP_TEXT, [OPENCLAW_ENTRY]: OPENCLAW_TEXT },
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(BOOTSTRAP);
    expect(problems[0]).toContain("runs a program when loaded but is not excluded");
  });

  test("reports both a misspelled entry key and the entry file it leaves unexcluded", () => {
    const misspelled = "src/cli/Deps-Bootstrap.ts";
    const problems = checkExclusions({ [misspelled]: entry() }, { [BOOTSTRAP]: BOOTSTRAP_TEXT });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain(misspelled);
    expect(problems[1]).toContain(BOOTSTRAP);
  });

  test("accepts an approved entry file that no exclusion names when it is guarded", () => {
    const guarded = `if (import.meta.main) {\n${BOOTSTRAP_TEXT}}\n`;
    expect(checkExclusions({}, { [BOOTSTRAP]: guarded })).toEqual([]);
  });

  test("the real list holds the host entry alone: the bootstrap entry is guarded", () => {
    expect(Object.keys(SMOKE_EXCLUSIONS)).toEqual([OPENCLAW_ENTRY]);
    expect(APPROVED_ENTRY_PATHS).toEqual([BOOTSTRAP]);
  });
});

const REPORT: SmokeReport = {
  modules: 2,
  digest: "abc",
  failures: [],
  registries: null,
};
const REPORT_LINE = `${SMOKE_REPORT_PREFIX}${JSON.stringify(REPORT)}`;

describe("the output parser", () => {
  test("accepts one report line ended by a line feed", () => {
    const output = parseSmokeOutput(`${REPORT_LINE}\n`);
    expect(output.report).toEqual(REPORT);
    expect(output.aborted).toBeNull();
    expect(output.problems).toEqual([]);
    expect(output.extra).toBe("");
  });

  test("accepts one report line ended by a carriage return and a line feed", () => {
    const output = parseSmokeOutput(`${REPORT_LINE}\r\n`);
    expect(output.report).toEqual(REPORT);
    expect(output.problems).toEqual([]);
    expect(output.extra).toBe("");
  });

  test("reports empty output", () => {
    expect(parseSmokeOutput("").problems).toEqual(["no output"]);
  });

  test("reports a report line without a final line feed", () => {
    expect(parseSmokeOutput(REPORT_LINE).problems).toContain("unterminated output");
  });

  test("reports an empty line after the report", () => {
    const output = parseSmokeOutput(`${REPORT_LINE}\n\n`);
    expect(output.problems).toContain("output beside the report");
    expect(output.report).toEqual(REPORT);
  });

  test("reports a line of text before the report and keeps it", () => {
    const output = parseSmokeOutput(`hello from a module\n${REPORT_LINE}\n`);
    expect(output.problems).toContain("output beside the report");
    expect(output.extra).toContain("hello from a module");
    expect(output.report).toEqual(REPORT);
  });

  test("keeps a line of text before the report the same with a carriage return and a line feed", () => {
    const withLineFeed = parseSmokeOutput(`hello from a module\n${REPORT_LINE}\n`);
    const withCarriageReturn = parseSmokeOutput(`hello from a module\r\n${REPORT_LINE}\r\n`);
    expect(withCarriageReturn).toEqual(withLineFeed);
    expect(withCarriageReturn.extra).toBe("hello from a module");
  });

  test("reports two report lines", () => {
    const output = parseSmokeOutput(`${REPORT_LINE}\n${REPORT_LINE}\n`);
    expect(output.problems).toContain("more than one report line");
  });

  test("reports a prefix followed by text that is not JSON", () => {
    const output = parseSmokeOutput(`${SMOKE_REPORT_PREFIX}not json\n`);
    expect(output.problems).toContain("malformed report");
    expect(output.report).toBeNull();
  });

  test("reports a prefix followed by JSON without modules", () => {
    const { modules: _modules, ...withoutModules } = REPORT;
    const output = parseSmokeOutput(`${SMOKE_REPORT_PREFIX}${JSON.stringify(withoutModules)}\n`);
    expect(output.problems).toContain("malformed report");
    expect(output.report).toBeNull();
  });

  test("accepts a single abort line", () => {
    const aborted = { during: "src/cli/quits.ts", code: 0 };
    const output = parseSmokeOutput(`${SMOKE_ABORT_PREFIX}${JSON.stringify(aborted)}\n`);
    expect(output.aborted).toEqual(aborted);
    expect(output.report).toBeNull();
    expect(output.problems).toEqual([]);
  });
});

describe("the order and the digest", () => {
  test("the entry comes first and exclusions are removed", () => {
    const ordered = orderSmokeModules(["src/a.ts", "src/cli/main.ts", "src/z.ts"], {
      "src/z.ts": entry(),
    });
    expect(ordered).toEqual(["src/cli/main.ts", "src/a.ts"]);
  });

  test("two lists that differ only in order have different digests", () => {
    const one = digestSmokeModules(["src/a.ts", "src/b.ts"]);
    const two = digestSmokeModules(["src/b.ts", "src/a.ts"]);
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(one).not.toBe(two);
  });

  test("the scan enters hidden directories and skips declaration files", () => {
    const root = mkTemp("o2b-startup-smoke-scan-");
    writeTree(root, {
      "src/.hidden/inside.ts": "export const a = 1;\n",
      "src/deep/nested/file.ts": "export const b = 1;\n",
      "src/deep/types.d.ts": "export type T = number;\n",
      "src/notes.md": "not a module\n",
    });
    expect(scanSmokeTree(root)).toEqual(["src/.hidden/inside.ts", "src/deep/nested/file.ts"]);
  });
});

/** The child's own timeout: half the timeout of the enclosing test or hook. */
const CHILD_TIMEOUT_MS = CLI_SPAWN_BUDGET_MS / 2;
const CHILD_PATH = join(import.meta.dir, "startup-smoke-child.ts");

interface SmokeRun {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly output: SmokeOutput;
}

/** Starts the child on `root` in the sandbox environment of this process. */
function runSmoke(root: string, registries: boolean): SmokeRun {
  const child = Bun.spawnSync(
    [process.execPath, CHILD_PATH, root, ...(registries ? [SMOKE_REGISTRIES_FLAG] : [])],
    {
      cwd: root,
      env: { ...process.env },
      stdout: "pipe",
      stderr: "pipe",
      timeout: CHILD_TIMEOUT_MS,
      // A module that handles SIGTERM and stalls would outlive the timeout.
      killSignal: "SIGKILL",
    },
  );
  const stdout = child.stdout.toString();
  const signal = child.signalCode ?? null;
  return {
    exitCode: child.exitCode,
    signal: signal === null ? null : String(signal),
    timedOut: child.exitedDueToTimeout === true,
    stdout,
    stderr: child.stderr.toString(),
    output: parseSmokeOutput(stdout),
  };
}

/** The message of a failed run, one statement per line. */
function describeSmokeFailure(run: SmokeRun): string {
  const lines: string[] = [];
  for (const failure of run.output.report?.failures ?? []) {
    lines.push(`${failure.module}: ${failure.error}`);
  }
  const aborted = run.output.aborted;
  if (aborted !== null) {
    lines.push(`the process ended while loading ${aborted.during} (exit code ${aborted.code})`);
  }
  if (run.timedOut) lines.push(`the child ran into its timeout of ${CHILD_TIMEOUT_MS} ms`);
  if (run.signal !== null) lines.push(`the child was ended by signal ${run.signal}`);
  lines.push(...run.output.problems);
  if (run.output.extra !== "") lines.push(`unexpected output:\n${run.output.extra}`);
  if (run.stderr !== "") lines.push(`standard error:\n${run.stderr}`);
  return lines.join("\n");
}

const ENTRY_RAN = `(globalThis as { entryRan?: boolean }).entryRan`;

const TREE_A_ORDER = [
  "src/cli/main.ts",
  "src/cli/a-prints.ts",
  "src/cli/good.ts",
  "src/mcp/z-throws.ts",
] as const;

const TREE_A: Readonly<Record<string, string>> = {
  "src/cli/main.ts": `${ENTRY_RAN} = true;\nthrow new Error("boom at load");\n`,
  "src/cli/a-prints.ts": `console.log("entry first: " + String(${ENTRY_RAN} === true));\nexport const p = 1;\n`,
  "src/cli/good.ts": "export const good = 1;\n",
  "src/mcp/z-throws.ts": `throw new Error("second boom");\n`,
  "src/core/types.d.ts": "export type T = number;\n",
};

const TREE_B: Readonly<Record<string, string>> = {
  "src/cli/main.ts": "export const ok = 1;\n",
  "src/cli/quits.ts": "process.exit(0);\n",
  "src/mcp/after.ts": "export const after = 1;\n",
};

const TREE_C: Readonly<Record<string, string>> = {
  "src/cli/main.ts": "export const ok = 1;\n",
  "src/cli/command-manifest.ts": `throw new Error("manifest boom");\n`,
  "src/core/serving/index.ts": `export const TOOL_SCOPES = ["alpha", "beta", "gamma", "delta"];\n`,
  "src/mcp/tools.ts":
    "export function buildToolTable(scope: string) {\n" +
    `  if (scope === "alpha") throw new Error("alpha boom");\n` +
    `  if (scope === "beta") return [];\n` +
    `  if (scope === "gamma") return [{ name: "x" }];\n` +
    `  return [{ name: "y", handler() { return 1; } }];\n` +
    "}\n",
};

/** Writes `files` to a fresh temporary directory and returns its path. */
function fixtureTree(prefix: string, files: Readonly<Record<string, string>>): string {
  const root = mkTemp(prefix);
  writeTree(root, files);
  return root;
}

describe("the child on fixture trees", () => {
  let treeA: SmokeRun;
  let treeB: SmokeRun;
  let treeC: SmokeRun;

  beforeAll(() => {
    treeA = runSmoke(fixtureTree("o2b-startup-smoke-a-", TREE_A), false);
    treeB = runSmoke(fixtureTree("o2b-startup-smoke-b-", TREE_B), false);
    treeC = runSmoke(fixtureTree("o2b-startup-smoke-c-", TREE_C), true);
  });

  test("modules that throw while loading are reported by name, the first and the last", () => {
    expect(treeA.exitCode).toBe(1);
    const report = treeA.output.report;
    expect(report?.modules).toBe(TREE_A_ORDER.length);
    expect(report?.failures.map((failure) => failure.module)).toEqual([
      "src/cli/main.ts",
      "src/mcp/z-throws.ts",
    ]);
    expect(report?.failures[0]?.error).toContain("boom at load");
    expect(report?.failures[1]?.error).toContain("second boom");
  });

  test("loading continues after the entry fails", () => {
    const last = treeA.output.report?.failures.at(-1);
    expect(last?.module).toBe(TREE_A_ORDER.at(-1));
  });

  test("the entry is loaded first", () => {
    expect(treeA.output.extra.split(/\r?\n/)).toContain("entry first: true");
    const digest = treeA.output.report?.digest;
    expect(digest).toBe(digestSmokeModules(TREE_A_ORDER));
    expect(digest).not.toBe(digestSmokeModules(TREE_A_ORDER.toSorted()));
  });

  test("a module that prints while loading is detected", () => {
    expect(treeA.output.problems).toContain(OUTPUT_BESIDE);
  });

  test("the failure message names the modules", () => {
    const message = describeSmokeFailure(treeA).split(/\r?\n/);
    expect(message).toContain("src/cli/main.ts: boom at load");
    expect(message).toContain("src/mcp/z-throws.ts: second boom");
    expect(message).toContain(OUTPUT_BESIDE);
    expect(message).toContain("entry first: true");
  });

  test("a module that ends the process is detected", () => {
    expect(treeB.output.report).toBeNull();
    expect(treeB.output.aborted).toEqual({ during: "src/cli/quits.ts", code: 0 });
    expect(describeSmokeFailure(treeB)).toContain(
      "the process ended while loading src/cli/quits.ts (exit code 0)",
    );
  });

  test("the registries are not asked of a tree without the flag", () => {
    expect(treeA.output.report?.registries).toBeNull();
  });

  test("every way a registry can fail is reported and none hides another", () => {
    expect(treeC.output.aborted).toBeNull();
    expect(treeC.output.problems).toEqual([]);
    expect(treeC.exitCode).toBe(1);
    const failures = treeC.output.report?.failures ?? [];
    expect(failures.map((failure) => failure.module)).toEqual([
      "src/cli/command-manifest.ts",
      "registry:tools:alpha",
      "registry:tools:beta",
      "registry:tools:gamma",
      "registry:commands",
    ]);
    expect(failures[0]?.error).toContain("manifest boom");
    expect(failures[1]?.error).toContain(REGISTRY_THREW);
    expect(failures[2]?.error).toContain(REGISTRY_NO_TOOL);
    expect(failures[3]?.error).toContain(REGISTRY_NO_HANDLER);
    expect(failures[4]?.error).toContain(REGISTRY_IMPORT_FAILED);
    expect(treeC.output.report?.registries).toEqual({
      tools: { alpha: 0, beta: 0, gamma: 1, delta: 1 },
      commands: 0,
    });
  });

  test("a timeout is reported as a timeout", () => {
    const run: SmokeRun = {
      exitCode: null,
      signal: null,
      timedOut: true,
      stdout: "",
      stderr: "",
      output: parseSmokeOutput(""),
    };
    const message = describeSmokeFailure(run);
    expect(message).toContain(`the child ran into its timeout of ${CHILD_TIMEOUT_MS} ms`);
    expect(message).toContain(OUTPUT_EMPTY);
    expect(message).not.toContain("src/");
  });
});

const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;
/** Floors that catch an empty or truncated listing, never exact counts. */
const MIN_MODULES = 1000;
const MIN_COMMANDS = 100;
const REAL_TOOL_SCOPES = ["full", "writer", "catalog"] as const;

/** The keys of every dependency field of the repository's `package.json`. */
function dependencyNames(): string[] {
  const manifest = JSON.parse(
    readFileSync(join(REPOSITORY_ROOT, "package.json"), "utf8"),
  ) as Record<string, unknown>;
  return DEPENDENCY_FIELDS.flatMap((field) =>
    Object.keys((manifest[field] as object | undefined) ?? {}),
  );
}

/** The test's own walk of `src/<dir>`: every `.ts` file but declarations, forward slashes. */
function walkSourceDir(dir: string): string[] {
  const base = join(REPOSITORY_ROOT, "src", dir);
  return readdirSync(base, { recursive: true, encoding: "utf8" })
    .map((name) => `src/${dir}/${name.replaceAll("\\", "/")}`)
    .filter((path) => path.endsWith(".ts") && !path.endsWith(".d.ts"))
    .filter((path) => statSync(join(REPOSITORY_ROOT, path)).isFile());
}

describe("the real tree", () => {
  let inventory: string[] = [];
  let expected: string[] = [];
  let exclusionProblems: string[] = [];
  let real: SmokeRun | null = null;

  beforeAll(() => {
    inventory = scanSmokeTree(REPOSITORY_ROOT);
    expected = orderSmokeModules(inventory, SMOKE_EXCLUSIONS);
    exclusionProblems = validateSmokeExclusions({
      exclusions: SMOKE_EXCLUSIONS,
      inventory,
      readText: (path) => readFileSync(join(REPOSITORY_ROOT, path), "utf8"),
      dependencyNames: dependencyNames(),
    });
    if (exclusionProblems.length === 0) {
      real = runSmoke(REPOSITORY_ROOT, true);
    }
  });

  test("the exclusions are valid", () => {
    expect(exclusionProblems, exclusionProblems.join("\n")).toEqual([]);
  });

  test("every source module loads in a fresh process", () => {
    expect(real).not.toBeNull();
    const run = real as SmokeRun;
    const message = describeSmokeFailure(run);
    expect(run.output.problems, message).toEqual([]);
    expect(run.output.report, message).not.toBeNull();
    expect(run.output.aborted, message).toBeNull();
    expect(run.output.report?.failures, message).toEqual([]);
    expect(run.exitCode, message).toBe(0);
    expect(run.signal, message).toBeNull();
    expect(run.timedOut, message).toBe(false);
  });

  test("nothing but the report is written to standard output", () => {
    expect(real?.output.extra).toBe("");
    expect(real?.output.problems).toEqual([]);
  });

  test("the child attempted exactly the independent inventory, in order", () => {
    const report = real?.output.report;
    expect(report?.modules).toBe(expected.length);
    expect(report?.digest).toBe(digestSmokeModules(expected));
    expect(expected.length).toBeGreaterThan(MIN_MODULES);
    expect(inventory.filter((path) => path.includes("\\"))).toEqual([]);
  });

  test("every command module and every tool module is in the inventory", () => {
    const walked = [...walkSourceDir("cli"), ...walkSourceDir("mcp")];
    expect(walked.filter((path) => !inventory.includes(path))).toEqual([]);
    const loadable = walked.filter((path) => !Object.hasOwn(SMOKE_EXCLUSIONS, path));
    expect(loadable.filter((path) => !expected.includes(path))).toEqual([]);
    expect(expected[0]).toBe(SMOKE_ENTRY);
  });

  test("the registries assemble", () => {
    const registries = real?.output.report?.registries;
    expect(registries).not.toBeNull();
    expect(registries).toBeDefined();
    for (const scope of REAL_TOOL_SCOPES) expect(registries?.tools[scope]).toBeGreaterThan(0);
    expect(registries?.commands).toBeGreaterThan(MIN_COMMANDS);
  });
});
