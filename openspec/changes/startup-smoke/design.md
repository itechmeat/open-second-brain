# Design

## Context

Facts about the tree this change is written against. Counts and timings go stale; they explain the design, and one that has drifted is re-measured and recorded, never a reason to stop (see `tasks.md`).

1. `src/` holds 1975 files whose name ends in `.ts`: 269 under `src/cli`, 138 under `src/mcp`, 2 under `src/openclaw` and the rest under `src/core`. Two of them are declaration files (`.d.ts`). `src/cli` has subdirectories (for example `src/cli/brain/verbs/`). No directory under `src/` has a name that starts with a dot.
2. Every launcher starts `src/cli/main.ts`; the MCP server is the command `o2b mcp` of the same entry. `src/cli/main.ts` runs the command line only under `if (import.meta.main)`, so loading it from another program runs nothing. It imports `./dispatch.ts` lazily, and the dispatcher imports most command modules lazily, one `await import(...)` per command.
3. `src/cli/deps-bootstrap.ts` is a second entry file, started by the product when the dependency tree of a checkout is missing. It has no `import.meta.main` guard: when loaded it installs dependencies, runs the command line with the arguments of the process (its text holds `main(process.argv.slice(2))` at top level) and ends the process. Loading it in a test would run the product. This is the safety assumption of the whole change.
4. `src/openclaw/index.ts` imports `openclaw/plugin-sdk/plugin-entry`. The package `openclaw` is not listed under `dependencies`, `devDependencies` or `optionalDependencies` of `package.json` (the key `openclaw` at the top level of that file is configuration, not a dependency), so the file cannot be loaded in this repository.
5. Measured on Linux with a throwaway prototype: one fresh `bun` process that loads `src/cli/main.ts` and then each of the other 1970 loadable files in sorted order finishes in about 0.3 seconds, with no failure, nothing on standard output, nothing on standard error, and no file written to the state, data or configuration directories it was given.
6. `src/mcp/tools.ts` exports `buildToolTable(scope)`; `src/mcp/tool-contract.ts` exports `TOOL_SCOPES` (`full`, `writer`, `catalog`). A tool definition has a `handler` function. `src/cli/command-manifest.ts` exports `manifestForJson()`.
7. The preload `tests/setup.ts` gives the test process a sandbox: an empty configuration file, no vault, state and data directories of the run. A child started with `env: { ...process.env }` inherits it. `tests/helpers/fresh-process.ts` starts such a child with `Bun.spawnSync([process.execPath, ...])`.
8. `tests/helpers/cli-timeout.ts` exports `CLI_SPAWN_BUDGET_MS` (60000), the per-test timeout for test files that start processes, applied with `setDefaultTimeout` at the top of the file. `tests/helpers/temp-dir.ts` exports `tempDirs()`, the factory for temporary directories a test file is guaranteed to remove.
9. The test runner picks files whose name ends in `.test.ts`. Other `.ts` files under `tests/` are helpers; `tsconfig.json` includes them in the type check.
10. The Windows job and the Linux job cut the suite into shards by timing files. A test file those files do not list weighs the median, a few hundred milliseconds. `CLAUDE.md` "Windows test shards": a pull request that adds a test file slower than a few seconds on Windows folds its own CI run into the Windows timing file.
11. On Windows a directory scan returns paths with backslashes, a child process may end its lines with a carriage return and a line feed, the file system ignores letter case, and a dynamic import of an absolute path with a drive letter needs a file URL.

## Goals / Non-Goals

**Goals:**

1. Every source module under `src/`, apart from a short verified list, is loaded in one fresh process, the entry module first, and a module that fails while loading fails the test by name.
2. The set and the order of the modules the child attempted are proven equal to an independent listing of `src/`, every file under `src/cli` and `src/mcp` among them.
3. A module that ends the process or writes any byte to standard output while loading fails the test.
4. In the same fresh process the tool table of every scope and the command manifest assemble, and a failure there never hides the failures found before it.
5. The modules are enumerated at run time: a new or relocated file is covered with no edit to the test.
6. The child is never started on the real tree with an exclusion list that is not proven valid first.
7. One process start for the proof on the real tree, three more for the proof that the test can fail; the test file within three seconds on Linux.
8. The same result on Linux and on Windows: paths with forward slashes and compared by exact string everywhere.

**Non-Goals:**

1. Running any command or tool.
2. Every possible load order: the proof covers the order "entry first, then every file in sorted order".
3. The hook scripts under `hooks/`, the plugin entries under `plugins/` and the launchers under `bin/` and `scripts/`.
4. Loading `src/openclaw/index.ts` with its host SDK.
5. Naming the module at fault when the child is killed from outside or runs into its timeout: then no abort line can be written, and the test reports the timeout or the signal instead.
6. Any change under `src/`, to `package.json`, `.github/workflows/ci.yml`, `CLAUDE.md` or `docs/`.

## Decisions

### Decision 1. Files

| Path | Kind | Holds |
| --- | --- | --- |
| `tests/contract/startup-smoke-child.ts` | new | the program the fresh process runs, and the pure functions and constants the test shares with it |
| `tests/contract/startup-smoke.test.ts` | new | the test |

No other deliverable changes, unless the timing rule of Decision 8 applies.

### Decision 2. The shared functions

`tests/contract/startup-smoke-child.ts` imports nothing from `src/` statically and exports:

```ts
export type SmokeExclusion =
  | { readonly kind: "entry"; readonly reason: string }
  | { readonly kind: "host-sdk"; readonly reason: string; readonly package: string };

export const SMOKE_EXCLUSIONS: Readonly<Record<string, SmokeExclusion>>;
export const APPROVED_ENTRY_PATHS: ReadonlyArray<string>;
export const ENTRY_EVIDENCE = "main(process.argv";

export const SMOKE_ENTRY = "src/cli/main.ts";

export function scanSmokeTree(root: string): string[];
export function orderSmokeModules(paths: ReadonlyArray<string>, exclusions: Readonly<Record<string, SmokeExclusion>>): string[];
export function digestSmokeModules(ordered: ReadonlyArray<string>): string;

export function validateSmokeExclusions(input: {
  readonly exclusions: Readonly<Record<string, SmokeExclusion>>;
  readonly inventory: ReadonlyArray<string>;
  readonly readText: (path: string) => string;
  readonly dependencyNames: ReadonlyArray<string>;
}): string[];

export const SMOKE_REPORT_PREFIX = "startup-smoke ";
export const SMOKE_ABORT_PREFIX = "startup-smoke-aborted ";

export interface SmokeReport {
  readonly modules: number;
  readonly digest: string;
  readonly failures: ReadonlyArray<{ readonly module: string; readonly error: string }>;
  readonly registries: null | {
    readonly tools: Readonly<Record<string, number>>;
    readonly commands: number;
  };
}

export interface SmokeOutput {
  readonly report: SmokeReport | null;
  readonly aborted: { readonly during: string | null; readonly code: number } | null;
  readonly problems: ReadonlyArray<string>;
  readonly extra: string;
}

export function parseSmokeOutput(stdout: string): SmokeOutput;
```

1. `scanSmokeTree(root)` returns every file under `<root>/src` whose name ends in `.ts` and not in `.d.ts`, as paths relative to the root. It enters every directory, also one whose name starts with a dot, with a recursive `readdirSync`. Every backslash of a path is replaced by a forward slash before anything else is done with it, and the result is sorted by code unit order.
2. `orderSmokeModules(paths, exclusions)` removes the keys of `exclusions` (exact string comparison) and returns `SMOKE_ENTRY` first when it is among the rest, then the others in the order given. It is the one definition of the load order, used by the child and by the test.
3. `digestSmokeModules(ordered)` returns the SHA-256 of the paths joined by a line feed, as lower-case hexadecimal. A report carries this digest of the modules the child attempted, so that the test can compare the complete set and order without the report holding two thousand paths.
4. `validateSmokeExclusions` returns one sentence per problem, and an empty list when the exclusions are valid. Its inputs are values, so it is tested with synthetic maps and never needs a child. The problems:
   - a key that is not, by exact string, a path of `inventory` (so a key that differs from the file name by letter case is a problem on every platform);
   - a reason of fewer than 20 characters;
   - an `entry` exclusion whose key is not in `APPROVED_ENTRY_PATHS`; one whose source text does not hold `ENTRY_EVIDENCE`, the positive sign that the file runs the command line at top level; one whose source text holds `import.meta.main`;
   - a `host-sdk` exclusion whose `package` is empty; whose `package` is in `dependencyNames`; or whose source text holds neither `from "<package>"` nor `from "<package>/`, that is, no import of exactly that package or of one of its subpaths. A package that merely starts with the same letters does not match.
   - a path of `APPROVED_ENTRY_PATHS` that is in `inventory`, whose source text holds `ENTRY_EVIDENCE` and not `import.meta.main`, and that no key names exactly: loading it would run the program, so a missing or misspelled `entry` exclusion stops the child from starting.
   An empty exclusion map is valid when no approved entry file would run a program.
5. `parseSmokeOutput(stdout)` decides strictly. Standard output is acceptable only when it is exactly one line: one of the two prefixes, a JSON text that parses to the matching shape, and one line end, which is a line feed with an optional carriage return before it. Then `report` or `aborted` is set, `problems` is empty and `extra` is the empty string. In every other case `problems` names what is wrong and `extra` holds the offending output verbatim:
   - `no output` when standard output is empty;
   - `unterminated output` when the last character is not a line feed;
   - `output beside the report` when there is any other line, an empty one included (so `console.log("")` in a module is caught), with those lines in `extra`;
   - `more than one report line` when two or more lines start with a prefix;
   - `malformed report` when the text after a prefix does not parse or lacks a field of the shape.
   When exactly one prefixed line is well formed, `report` or `aborted` is still set beside the problems, so that a message can show what the child found.
6. `SMOKE_EXCLUSIONS` holds exactly these two entries, keyed by path with forward slashes, and `APPROVED_ENTRY_PATHS` holds exactly `src/cli/deps-bootstrap.ts`:

   | Key | Kind | Package | Reason |
   | --- | --- | --- | --- |
   | `src/cli/deps-bootstrap.ts` | `entry` | | `Entry file of a self-start: it installs dependencies and runs the command line when loaded.` |
   | `src/openclaw/index.ts` | `host-sdk` | `openclaw` | `Imports the plugin SDK of its host, which this package does not install.` |

A new `entry` exclusion needs its path added to `APPROVED_ENTRY_PATHS` in the same change, and a new `host-sdk` exclusion names its package; no other kind exists. Any other module that cannot be loaded is a defect of that module, not a candidate for the list.

### Decision 3. The child program

Run as a program (under `if (import.meta.main)`), with the arguments `<root>` and optionally `--registries`. It keeps three variables: `during`, the step in progress (a module path, a registry name or `null`); `attempted`, the list of module paths it tried to load; and `reported`, false until the report line is written.

1. It installs a listener for the `exit` event of the process. When the process ends while `reported` is false, the listener writes `startup-smoke-aborted ` followed by `JSON.stringify({ during, code })` and a line feed to standard output, where `code` is the exit code. The listener runs for an exit the program or a module causes; it cannot run when the process is killed from outside.
2. The load order is `orderSmokeModules(scanSmokeTree(root), SMOKE_EXCLUSIONS)`. Every module of that order, the entry included, goes through one loop: `during` is set to the module path, the path is appended to `attempted`, the module is loaded with `await import(pathToFileURL(join(root, module)).href)` inside `try`, and a load that throws or rejects is recorded as a failure with the module path and the first line of the error message, cut to 300 characters. Loading continues with the next module; the loop never stops early.
3. With `--registries`, the steps below follow. Each import and each call is inside a `try` of its own, so that nothing of this part ends the program or skips a later step. A module that already failed in the loop fails again here, since a failed evaluation is remembered; that is recorded as a registry failure beside the module failure.
   - `during` is set to `registry:tools`; `src/mcp/tool-contract.ts` and `src/mcp/tools.ts` are imported from the root. A failure is recorded under the module `registry:tools`, `tools` stays an empty object, and the scope steps are skipped.
   - For every scope of `TOOL_SCOPES`, in order, in its own `try`: `during` is set to `registry:tools:<scope>` and `buildToolTable(scope)` is called. The number of tools is recorded under the scope, 0 when the call throws. A call that throws, a table with no tool, and a table with a tool whose `handler` is not a function are each recorded as a failure under the module `registry:tools:<scope>`, with an error text that says which of the three it is. The next scope is then built whatever happened.
   - `during` is set to `registry:commands`; `src/cli/command-manifest.ts` is imported and `manifestForJson()` called; the number of commands at all levels is recorded. An import or call that fails, or a manifest with no command, is recorded as a failure under the module `registry:commands`, with the count 0.
4. `during` is set to `null`. The report is `modules` equal to the length of `attempted` (the number of import attempts, failed ones included, never the length of a listing), `digest` equal to `digestSmokeModules(attempted)`, the failures in the order they were recorded, and `registries` (`null` without `--registries`). The program writes exactly one line to standard output, `startup-smoke ` followed by `JSON.stringify(report)` and a line feed, sets `reported` to true, and ends the process with code 0 when `failures` is empty and 1 otherwise. It writes nothing else to standard output.
5. Both lines are written with `writeSync(1, text)` of `node:fs`, so that they are complete before the process ends on every platform; a write through the stream object may be cut short by the exit.

### Decision 4. How the test runs the child

`tests/contract/startup-smoke.test.ts` sets `setDefaultTimeout(CLI_SPAWN_BUDGET_MS)` and holds two helpers.

```ts
const CHILD_TIMEOUT_MS = 30_000;

function runSmoke(root: string, registries: boolean): {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  output: SmokeOutput;
}
```

`runSmoke` starts `Bun.spawnSync([process.execPath, <child path>, root, ...(registries ? ["--registries"] : [])], { cwd: root, env: { ...process.env }, stdout: "pipe", stderr: "pipe", timeout: CHILD_TIMEOUT_MS })` and returns the exit code, the signal the process ended with (or `null`), whether the timeout ended it, both streams as text, and `parseSmokeOutput(stdout)`. The child's timeout is half the timeout of the enclosing test or hook, so a child that hangs is ended and reported with time to spare, instead of the test itself timing out with no message.

`describeSmokeFailure(result)` builds the message of a failed run, one statement per line, in this order: `<module>: <error>` for every failure of the report; `the process ended while loading <during> (exit code <n>)` when an abort line was read; `the child ran into its timeout of 30000 ms` when `timedOut`; `the child was ended by signal <name>` when a signal is set; every problem of `output.problems`; `unexpected output:` followed by `output.extra` when it is not empty; and last `standard error:` followed by the child's standard error when it is not empty. The module at fault is named whenever the child could write a report or an abort line; for a timeout or a signal the message says so and names no module.

The real tree is prepared once, in `beforeAll`, in this order, and the child is started only when the second step found nothing:

1. `inventory = scanSmokeTree(repositoryRoot)`; the dependency names are the keys of `dependencies`, `devDependencies` and `optionalDependencies` of `package.json`.
2. `exclusionProblems = validateSmokeExclusions({ exclusions: SMOKE_EXCLUSIONS, inventory, readText, dependencyNames })`.
3. Only if `exclusionProblems` is empty: `real = runSmoke(repositoryRoot, true)`. Otherwise `real` stays `null` and no process is started.

So a wrong exclusion list can never load `src/cli/deps-bootstrap.ts`: the list is proven against an independent, case-exact inventory before the one start.

### Decision 5. Cases on the real tree

| Case | Asserts |
| --- | --- |
| the exclusions are valid | `exclusionProblems` is an empty list; the assertion message is the list |
| every source module loads in a fresh process | `real` is not `null`; its `output.problems` is empty, `output.report` is present and `output.aborted` is null; `report.failures` is an empty list; the exit code is 0, `signal` is null and `timedOut` is false; on failure the assertion message is `describeSmokeFailure(real)` |
| nothing but the report is written to standard output | `real.output.extra` is the empty string and `real.output.problems` is empty |
| the child attempted exactly the independent inventory, in order | `expected = orderSmokeModules(inventory, SMOKE_EXCLUSIONS)`; `report.modules` equals `expected.length`; `report.digest` equals `digestSmokeModules(expected)`; `expected.length` is above 1000; no path of `inventory` holds a backslash |
| every command module and every tool module is in the inventory | a walk the test writes itself (a recursive `readdirSync` of `src/cli` and of `src/mcp`, every directory entered, separators replaced by forward slashes, files ending in `.ts` and not in `.d.ts` kept) gives only paths that are in `inventory`, and every such path that is no key of `SMOKE_EXCLUSIONS` is in `expected`; `expected[0]` is `src/cli/main.ts` |
| the registries assemble | `report.registries` is present; `tools.full`, `tools.writer` and `tools.catalog` are each above 0; `commands` is above 100 |

The test asserts no exact count of modules, tools or commands, so that ordinary changes to `src/` never touch it.

### Decision 6. Cases that prove the test can fail

None of these cases starts the child on the real tree, and none edits a tracked file.

**The exclusion check**, with `validateSmokeExclusions` on synthetic inputs (an inventory of three paths, a `readText` that returns given texts, a list of dependency names). One case per row; each asserts exactly one problem that names the key:

| Synthetic exclusion | Problem |
| --- | --- |
| a key that is not in the inventory | not a file of the tree |
| the key `src/cli/Deps-Bootstrap.ts` while the inventory holds `src/cli/deps-bootstrap.ts` | not a file of the tree: letter case counts |
| a reason of ten characters | reason too short |
| an `entry` key that is in the inventory but not in `APPROVED_ENTRY_PATHS` | not an approved entry path |
| an approved `entry` key whose text lacks `main(process.argv` | no evidence that it runs a program |
| an approved `entry` key whose text holds both the evidence and `import.meta.main` | guarded |
| a `host-sdk` entry with `package` `""` | package not named |
| a `host-sdk` entry whose package is among the dependency names | package is installed |
| a `host-sdk` entry with package `openclaw` whose text holds only `from "openclaw-extra/x"` | no import of that package |

Two further cases: the two real entries with texts that hold `main(process.argv.slice(2))` and `from "openclaw/plugin-sdk/plugin-entry"` give no problem; an empty map gives no problem. Three more cover the unexcluded entry file: a map without the bootstrap key, while its text holds the evidence, gives exactly one problem that names it; a misspelled bootstrap key gives two, the key and the file it leaves unexcluded; a map without the key gives no problem when the text is guarded by `import.meta.main`.

**The output parser**, with `parseSmokeOutput` on strings: a single well-formed report line gives the report and no problem, with a line feed and with a carriage return and a line feed; the empty string gives `no output`; a report line without a final line feed gives `unterminated output`; a report line followed by an empty line gives `output beside the report`; a line of text before the report gives `output beside the report` with that line in `extra`; two report lines give `more than one report line`; a prefix followed by text that is not JSON gives `malformed report`; a prefix followed by JSON without `modules` gives `malformed report`; a single abort line gives `aborted` and no problem.

**The order and the digest**: `orderSmokeModules` of `["src/a.ts", "src/cli/main.ts", "src/z.ts"]` with an exclusion for `src/z.ts` gives `["src/cli/main.ts", "src/a.ts"]`; `digestSmokeModules` of two lists that differ only in order gives two different digests; `scanSmokeTree` on a temporary tree with a directory named `.hidden` that holds a `.ts` file, a nested directory and a `.d.ts` file lists the hidden file and the nested file with forward slashes and not the declaration file.

**The child on three small trees**, written to directories from `tempDirs()`. Their modules import nothing outside the tree, so they need no installed dependency. Trees A and B are run with `runSmoke(root, false)`, tree C with `runSmoke(root, true)`.

Tree A. Its load order is `src/cli/main.ts`, `src/cli/a-prints.ts`, `src/cli/good.ts`, `src/mcp/z-throws.ts`; alphabetical order would put `src/cli/a-prints.ts` first.

| Path | Content |
| --- | --- |
| `src/cli/main.ts` | `(globalThis as { entryRan?: boolean }).entryRan = true; throw new Error("boom at load");` |
| `src/cli/a-prints.ts` | `console.log("entry first: " + String((globalThis as { entryRan?: boolean }).entryRan === true)); export const p = 1;` |
| `src/cli/good.ts` | `export const good = 1;` |
| `src/mcp/z-throws.ts` | `throw new Error("second boom");` |
| `src/core/types.d.ts` | `export type T = number;` |

Tree B:

| Path | Content |
| --- | --- |
| `src/cli/main.ts` | `export const ok = 1;` |
| `src/cli/quits.ts` | `process.exit(0);` |
| `src/mcp/after.ts` | `export const after = 1;` |

Tree C, whose tool contract loads and whose builder fails in three ways before it succeeds once:

| Path | Content |
| --- | --- |
| `src/cli/main.ts` | `export const ok = 1;` |
| `src/cli/command-manifest.ts` | `throw new Error("manifest boom");` |
| `src/mcp/tool-contract.ts` | `export const TOOL_SCOPES = ["alpha", "beta", "gamma", "delta"];` |
| `src/mcp/tools.ts` | `export function buildToolTable(scope: string) { if (scope === "alpha") throw new Error("alpha boom"); if (scope === "beta") return []; if (scope === "gamma") return [{ name: "x" }]; return [{ name: "y", handler() { return 1; } }]; }` |

| Case | Asserts |
| --- | --- |
| modules that throw while loading are reported by name, the first and the last | tree A: exit code 1; `report.modules` is 4 (the declaration file is no module); `report.failures` has exactly two entries, in this order: `src/cli/main.ts` whose error holds `boom at load`, then `src/mcp/z-throws.ts` whose error holds `second boom` |
| loading continues after the entry fails | tree A: the second failure is present, and it comes from the last module of the load order |
| the entry is loaded first | tree A: `output.extra` holds the line `entry first: true`; `report.digest` equals `digestSmokeModules` of the four paths in the load order stated above, and differs from the digest of the same paths in alphabetical order |
| a module that prints while loading is detected | tree A: `output.problems` holds `output beside the report` |
| the failure message names the modules | `describeSmokeFailure` of the tree A result holds the lines `src/cli/main.ts: boom at load` and `src/mcp/z-throws.ts: second boom`, the problem `output beside the report` and the line `entry first: true` |
| a module that ends the process is detected | tree B: `output.report` is null; `output.aborted` is present with `during` equal to `src/cli/quits.ts` and `code` 0; `describeSmokeFailure` holds `the process ended while loading src/cli/quits.ts (exit code 0)` |
| the registries are not asked of a tree without the flag | tree A: `report.registries` is null |
| every way a registry can fail is reported and none hides another | tree C: `output.aborted` is null, `output.problems` is empty and the exit code is 1; `report.failures` holds, in this order, the modules `src/cli/command-manifest.ts` (error holds `manifest boom`), `registry:tools:alpha` (the call threw), `registry:tools:beta` (no tool), `registry:tools:gamma` (a handler is missing) and `registry:commands` (the import failed); there is no failure for `registry:tools:delta`; `report.registries.tools` equals `{ alpha: 0, beta: 0, gamma: 1, delta: 1 }` and `report.registries.commands` is 0 |
| a timeout is reported as a timeout | `describeSmokeFailure` of a hand-built result with `timedOut` true, no report and no abort line holds `the child ran into its timeout of 30000 ms` and `no output`, and names no module |

### Decision 7. What a failure message holds

The assertion message of the second case of Decision 5 is `describeSmokeFailure(real)` (Decision 4). It names the module to fix whenever the child could write a report or an abort line, and otherwise states the timeout or the signal, so the cause can be read from the failed run alone.

### Decision 8. Cost, changelog and version

1. Budget: the test file runs within 3000 milliseconds on Linux, with four process starts: one on the real tree and one per fixture tree. The figure `bun test tests/contract/startup-smoke.test.ts` prints is recorded in the summary.
2. Windows: if the Windows shards of the pull request report the new test file above 5000 milliseconds, the run is folded into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>` as `CLAUDE.md` "Windows test shards" says, and the changed timing file is part of the pull request. Otherwise no timing file changes. The Linux timing file is not edited by hand.
3. No version bump and no release heading. No line under `## [Unreleased]` of `CHANGELOG.md`: that section lists what a user of the product can observe, and this change adds a test.
4. No entry in `docs/catalog/`: no command, tool, hook, skill or setting is added.

## Risks / Trade-offs

1. One load order is proven, not all. A cycle that initialises correctly from the entry and fails when a lazy module is loaded in another order than sorted is not found. The order chosen is the one closest to the product; a process per module is too slow.
2. A module that starts a timer or a listener while loading would keep the child alive. The child ends the process itself after the report, and the start has a timeout of 30 seconds, reported as such.
3. A platform on which a module fails to load fails the test on that platform only. That is the intent: it is a start-up defect there. The exclusion list is not the remedy unless the file is one of the two kinds.
4. The child loads about two thousand files, so its cost grows with the tree. Measured at about a third of a second on Linux; the Windows figure is read from the first run.
5. Standard error of the child is shown on failure and not asserted, because a runtime may print warnings of its own there.
6. The evidence for an `entry` exclusion is a text match on one known file. It is deliberately narrow: the list of approved paths is the real control, and the evidence only keeps an approved path from staying on the list after the file stops running a program.
