# Design

## Context

The counts and times below are observations from the initial tree. Repeat the measurements on the implementation tree. Drift in these figures is expected.

1. `tests/helpers/run-cli.ts` (653 lines; `openspec/project.md` holds a file to 700) exports `runCli(args, opts)`, the options `env`, `stdin`, `cwd`, `subprocess` and `limitMs`, and the result `RunResult` with `stdout`, `stderr`, `returncode` and the optional `warning` and `stdoutBytes`. A run starts a child only when `subprocess` is `true` or `stdin` is given; every other run happens in the test process. 356 test files call `runCli`.
2. The in-process run today builds the environment of the run, replaces `process.env` with it, changes the working directory (the repository root unless `cwd` is given), replaces `process.stdout.write` and `process.stderr.write` with capturing functions, awaits `main(args)` of `src/cli/main.ts` (which returns the exit code and runs nothing when merely loaded), and puts all four back in a `finally`. A throw becomes return code 1 with the stack on `stderr`. A second in-process run while one is open is refused with `ConcurrentInProcessRunError`; the flag covers the whole body, set-up included. `tests/cli/run-cli-helper.test.ts` proves the refusal and that the flag clears.
3. The current run does not protect the test process from `process.exit`, changes to `process.exitCode` or leftover signal and error handlers. Cleanup must distinguish command listeners from permanent hooks. Both `src/core/search/store-exit.ts` and `src/core/brain/sync-lockfile.ts` install an `exit` listener on first use behind `exitHookInstalled`. Removing either leaves the flag set and disables cleanup for the rest of the process. The installed `proper-lockfile/lib/lockfile.js` calls `onExit` at module load. In `signal-exit/index.js` that call registers signal listeners. With the `tests/setup.ts` preload on Linux, both modules were loaded before the test body and the same `SIGINT`, `SIGTERM` and `SIGHUP` handlers were present before, during and after the first lock.
4. Standard input. The product reads it in three ways: `Bun.stdin.stream()` (`src/cli/stdin.ts`), `readFileSync(0)` and `process.stdin`. None can be fed in the test process without a change under `src/` or a replaced runtime global, which is why a `stdin` text forces a child.
5. `src/mcp/server.ts` exports `MCPServer`, constructed as `new MCPServer({ vault, configPath?, repoRoot? }, runtimeOptions?)`, and the types `MCPServerRuntimeOptions`, `JsonRpcRequest` and `JsonRpcResponse`. `handleRequest(request)` resolves to a `JsonRpcResponse`, or `null` for a notification. The result of `tools/call` holds `content` (a list whose first entry has `text`), `structuredContent` and `isError`. A server built with no `reach` option answers with the narrowest reach; `TRANSPORT_REACH` of `src/core/graph/transport-reach.ts` holds `local` and `remote`. About 180 test files build a server this way, each with its own wrapper around a call.
6. `tests/helpers/test-vault.ts` exports `makeTestVault`, which creates a vault and a configuration file and points `OPEN_SECOND_BRAIN_CONFIG` at it until `cleanup`. `tests/helpers/temp-dir.ts` exports `tempDirs()`, the factory for temporary directories a test file is guaranteed to remove. `tests/helpers/cli-timeout.ts` exports `CLI_SPAWN_BUDGET_MS`.
7. The preload `tests/setup.ts` fails a test that leaves one of the nine location variables of `GUARDED_ENV` (`tests/helpers/env-leak-guard.ts`) changed. It does not look at the working directory, the exit code or listeners.
8. The test files of one process run one after another. Two in-process runs overlap only through a promise that is not awaited or through tests marked concurrent.
9. The initial tree contains 2921 test files. A text count including `spawnWithLimit(` finds 353 starting files (12.1 percent). The overlapping rules count 244 direct, 26 subprocess, 30 stdin and 80 helper matches. Only 20 match stdin alone. By area, 166 of 2009 core files, 76 of 333 CLI files, 64 of 89 hook files, 11 of 396 MCP files and 36 of 94 other files start a process.
10. The timing files `.github/linux-test-timings.json` and `.github/windows-test-timings.json` have the shape `{ "version": 1, "files": { "<path with forward slashes>": <milliseconds> } }`. Linux lists 2798 test files totalling 4,145,101 ms. Windows lists 2751 totalling 4,041,418 ms. The starting files account for 47.9 percent and 47.8 percent respectively.
11. By the pairing rule of Decision 5, 124 of the 729 test files under `tests/cli` and `tests/mcp` have a core test file of the same name key (68 and 56).
12. The five conversions in Decision 6 target CLI validation, reporting, partition commands and server behaviour. In `tests/cli/store-partition.test.ts`, each case initializes a temporary store and checks command output and exit codes. A trial without empty input passed all nine tests and 87 expectations with the input pipe open. Keep `tests/cli/store-only-feedback.test.ts` unchanged. Its `store init` seeds `seenSwitched` in `src/core/store/store-only.ts`, and `tests/setup.ts` leaves that set intact. Only a fresh feedback process proves that the persisted switch can be read. The scope and writer tests still need one and two request streams respectively. The launch tests need the actual CLI to forward both `--harness` and `--host-target`.
13. The Windows job and the Linux job cut the suite into shards by the timing files. A test file those files do not list weighs the median. `CLAUDE.md` "Windows test shards": a pull request that adds a test file slower than a few seconds on Windows folds its own CI run into the Windows timing file.
14. On Windows a directory scan returns paths with backslashes, the file system ignores letter case, and a text file may be checked out with a carriage return before each line feed.

## Goals / Non-Goals

**Goals:**

1. Restore the environment, working directory, both output writers, `process.exit` and `process.exitCode` after a run. Intercept exits and clean up command listeners while preserving permanent hooks.
2. Each of those guarantees is proven with an entry function written for the proof.
3. `runCli` keeps its signature, its options and its results for every existing caller.
4. A tool call on a server object over a temporary vault through one helper that changes no process-wide state.
5. A command run and a tool call never overlap; whichever starts second is refused by name.
6. A measure that can be recomputed from a tree and gives the same result on Linux and on Windows, and its recorded baseline.
7. Five named test files converted, with the same cases and expectations and a measured time before and after.

**Non-Goals:**

1. Standard input in the test process ("Context" item 4). A run that passes `stdin` still starts a child.
2. Resetting module state such as a cached home directory or a remembered store switch. Tests that require a fresh process keep `subprocess: true`.
3. Capturing output written through `console`: the in-process run never captured it and six files under `src/core` write that way.
4. Overlapping in-process runs. They stay refused.
5. Hook tests, and any conversion beyond Decision 6.
6. A gate on the baseline, a CI step, a pre-commit line.
7. Any change under `src/`, to `.github/workflows/ci.yml`, `CLAUDE.md`, `CHANGELOG.md` or `docs/`.

## Decisions

### Decision 1. Files

| Path | Kind | Holds |
| --- | --- | --- |
| `tests/helpers/in-process-cli.ts` | new | the in-process run with the entry as a parameter, and the rule that keeps runs and tool calls apart |
| `tests/helpers/in-process-cli.test.ts` | new | the proofs of Decision 7 for the run |
| `tests/helpers/run-cli.ts` | changed | its in-process path calls the new core; every export keeps its name and meaning |
| `tests/helpers/in-process-mcp.ts` | new | the server object on a temporary vault |
| `tests/helpers/in-process-mcp.test.ts` | new | the proofs of Decision 7 for the tool call |
| `scripts/outer-test-measure.ts` | new | the measure |
| `tests/scripts/outer-test-measure.test.ts` | new | the proofs of Decision 7 for the measure |
| `.github/outer-test-baseline.json` | new | the recorded result |
| `package.json` | changed | the script line `"outer-tests:measure": "bun run scripts/outer-test-measure.ts"` |
| the five test files of Decision 6 | changed | process starts replaced |

### Decision 2. The in-process command run

`tests/helpers/in-process-cli.ts` imports nothing from `src/` and exports:

```ts
export type CliEntry = (args: ReadonlyArray<string>) => Promise<number>;

export interface InProcessRunOptions {
  readonly env: Record<string, string>;
  readonly cwd: string;
}

export interface InProcessRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly returncode: number;
  readonly warning?: string;
}

export const WATCHED_PROCESS_EVENTS: ReadonlyArray<string>;

export class ConcurrentInProcessRunError extends Error {}

export function runInProcess(
  entry: CliEntry,
  args: ReadonlyArray<string>,
  options: InProcessRunOptions,
): Promise<InProcessRunResult>;

export function withToolCall<T>(label: string, body: () => Promise<T>): Promise<T>;
```

A run is open from the call of `runInProcess` until its promise settles. For one run:

1. **Environment.** While the entry runs, `process.env` is the object `options.env`. When the run closes, `process.env` is the same object it was before the run, by identity.
2. **Working directory.** The entry runs in `options.cwd` if the change of directory succeeds. As in `runCli`, a missing target leaves the working directory unchanged. On close the original directory is restored if it still exists.
3. **Output.** Everything written through `process.stdout.write` and `process.stderr.write` while the run is open is in `stdout` and `stderr` and reaches neither stream of the test process. On close both original writer functions are restored by identity.
4. **Exit.** A call of `process.exit` while the run is open does not end the test process and does not return to its caller. The run's `returncode` is the code of the first such call: its argument when that is a number, else `process.exitCode` at that moment when that is a number, else 0. It stays that code whatever the entry returns or throws afterwards. The interruption that keeps the call from returning writes nothing to either stream; output written before the call is kept, and so is output written after it by code that caught the interruption, the stack of a later error included (item 7). When the run closes, `process.exit` is the function it was before, by identity.
5. **Exit code.** When the run closes, `process.exitCode` is the value it had before the run. A value the entry set does not change `returncode`, except through item 4.
6. **Listeners.** `WATCHED_PROCESS_EVENTS` contains exactly `beforeExit`, `uncaughtException`, `unhandledRejection`, `SIGINT`, `SIGTERM` and `SIGHUP`. Remove only registrations added during the run that remain on these events at close. Preserve earlier registrations, including when the same function was added again. `warning` names each affected event and the number removed. It is absent when nothing was removed. Leave `exit` registrations alone and never warn about them. The process-lifetime handlers of `proper-lockfile` and `signal-exit` must survive without warnings. If a platform installs them lazily, prime them before the first snapshot or exempt only those permanent registrations. Command listeners on the same signals remain subject to cleanup.
7. **Result.** With no exit call, `returncode` is the number the entry resolved to. An entry that throws or rejects gives `returncode` 1, or the code of item 4 after an exit call, with the stack of the error appended to `stderr`.
8. **Overlap.** `runInProcess` rejects with `ConcurrentInProcessRunError` when a run is open or a tool call is in flight. `withToolCall` rejects with the same error when a run is open; it lets tool calls overlap each other, and counts one call in flight until `body` settles. The message names what was started and what was open: a run by its arguments as a JSON list, a tool call by its `label`. A run blocked by multiple calls names the pending labels. Each operation releases its own guard on every outcome, including a throw during setup.
9. Items 1 to 6 hold when the entry throws, rejects or calls `process.exit`, and the count of tool calls in flight returns to what it was when `body` rejects or throws.

`tests/helpers/run-cli.ts` keeps `runCli`, `RunCliOptions`, `RunResult`, `ConcurrentInProcessRunError` (the class of the new module, exported again), `perUserSandbox`, `spawnWithLimit` and its other exports. Its in-process path becomes `runInProcess(main, args, { env, cwd })` with the environment it builds today and the working directory it uses today, and removes the temporary directory of the environment as today. Its process path does not change. The cases of `tests/cli/run-cli-helper.test.ts` and `tests/helpers/run-cli-home.test.ts` pass with no edit.

The limit of the guarantee: a `process.exit` call made from a callback that runs after the run closed reaches the real function, and one made while the run is open from a callback outside the awaited chain of the entry surfaces as an error of that callback. A command that ends itself from a timer or a signal handler keeps `subprocess: true`.

### Decision 3. The in-process tool call

`tests/helpers/in-process-mcp.ts` exports:

```ts
export interface McpHarnessOptions {
  /** Create the `Brain/` tree (default true). */
  readonly brain?: boolean;
  /** Lines appended to the configuration file. */
  readonly config?: string;
  /** Options of the server; `reach` is local unless given. */
  readonly runtime?: MCPServerRuntimeOptions;
}

export interface McpToolOutcome {
  readonly isError: boolean;
  readonly text: string;
  readonly structured: unknown;
  readonly response: JsonRpcResponse;
}

export interface McpHarness {
  readonly root: string;
  readonly vault: string;
  readonly configPath: string;
  readonly server: MCPServer;
  call(name: string, args?: Record<string, unknown>): Promise<McpToolOutcome>;
  request(method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse>;
}

export function mcpHarness(
  mkTemp: (prefix: string) => string,
  options?: McpHarnessOptions,
): McpHarness;

export function toolOutcome(response: JsonRpcResponse): McpToolOutcome;
```

1. `mkTemp` is the function `tempDirs()` returns, so the test file that asked for the harness removes its directory. `root` is one new directory from it; `vault` is `<root>/vault`, with a `Brain` directory unless `brain` is `false`; `configPath` is `<root>/config.yaml`, holding the `vault:` line in the form `tests/helpers/test-vault.ts` writes, followed by `config`.
2. The server uses that vault and configuration path and honours `options.runtime`. The harness defaults to `TRANSPORT_REACH.local` even though a bare server defaults to `TRANSPORT_REACH.remote`.
3. `request(method, params)` sends one JSON-RPC request with a fresh numeric id through `server.handleRequest` inside `withToolCall`, with the label `<method>`, or `tools/call <name>` for a tool call, and resolves to the response. It rejects when the server answers `null`.
4. `call(name, args)` is `request("tools/call", { name, arguments: args ?? {} })` read into an outcome by `toolOutcome`, a pure function. When the response holds `error`: `isError` is `true`, `text` is the error message and `structured` is the error data or `null`. Otherwise `isError` is `true` exactly when the result's `isError` is `true`, `text` is the text of the first content entry or the empty string, and `structured` is `structuredContent` or `null`.
5. The helper uses explicit vault and configuration paths and leaves the environment and working directory unchanged. A test whose tool needs a store sets one up with `tests/helpers/test-store.ts`, as today.

### Decision 4. The measure

The measure accepts test and helper texts, the Linux and Windows timing maps, a previous baseline or `null`, and a UTC date. Its classification, sampling and report calculations are testable on synthetic inputs without reading the checkout.

Run `bun run outer-tests:measure` from the repository root to print one JSON report to standard output and exit 0. With `--write`, the command writes `.github/outer-test-baseline.json` instead. The script measures the current working directory so the same command line can be tested on an isolated fixture tree.

Invalid `NOT_STARTERS` entries and malformed timing files yield exit code 1, one diagnostic per problem on standard error naming the key or timing file, no standard output and no creation or replacement of a baseline. A timing file must parse as JSON with numeric `version` 1 and a `files` object mapping paths to finite nonnegative numbers. Arrays and null are invalid.

Every path is relative to the repository root with forward slashes, whatever the platform; lists are sorted by code unit order; the texts are read as UTF-8 and a carriage return before a line feed changes no result. So the report of one tree is the same on Linux and on Windows, the date apart.

**A test file** is a file under `tests/` whose name ends in `.test.ts`. **A helper file** is any other file under `tests/` whose name ends in `.ts`.

**A start token** is one of `Bun.spawn(`, `Bun.spawnSync(`, `spawn(`, `spawnSync(`, `execFileSync(`, `execSync(`, `execFile(`, `fork(` and `spawnWithLimit(`, each as a whole identifier. `spawnWithLimit` is the export of `tests/helpers/run-cli.ts` that starts a child for any caller, with neither of the two options. These are text matches, including comments. Count a file once overall and once per matching rule.

A test file **starts a process** when at least one rule holds:

| Rule | Holds when |
| --- | --- |
| `direct` | the text of the test file holds a start token |
| `subprocess` | the text holds `subprocess:` followed by optional white space and `true` |
| `stdin` | the text holds `runCli(` and holds `stdin:` |
| `helper` | the test file imports, directly or through other helper files, a helper file whose text holds a start token and that is no key of `NOT_STARTERS` |

An import is a relative specifier in `from "<specifier>"` or `import("<specifier>")` with either quote style. Resolve the literal path against the importing directory and match helper paths exactly after normalization. Cyclic imports must terminate and count each matching test once. A key of `NOT_STARTERS` is neither counted nor followed. `NOT_STARTERS` maps a path to a reason and holds exactly:

| Key | Reason |
| --- | --- |
| `tests/helpers/run-cli.ts` | `Its callers start a child through the options the rules subprocess and stdin count, or through spawnWithLimit, a start token.` |
| `tests/helpers/windows-process-probe.ts` | `Windows diagnostics for a stalled child. Tests reach the probe through tests/helpers/cli-timeout.ts for a timeout constant.` |

An entry is invalid when its key is no helper file of the tree, when the text of that file holds no start token, or when its reason has fewer than 20 characters.

**The area** of a test file is the second segment of its path when that is `cli`, `mcp`, `hooks` or `core`, and `other` otherwise.

**The time** of a platform is taken from its timing file: `listed` is the number of test files the file lists, `unlisted` the number it does not, `total_ms` the sum over the listed test files, `starting_ms` the sum over those of them that start a process. A path the timing file lists that is no test file of the tree is ignored. Unlisted files add nothing; they are counted so that the share shows how much it leaves out.

### Decision 5. The baseline and the repetition estimate

The report and `.github/outer-test-baseline.json` share the following shape. The saved baseline must end in a line feed and pass `bun run fmt:check`, including the layout of short candidate pairs under the repository's 100-column format.

```json
{
  "version": 1,
  "measured": "<YYYY-MM-DD, UTC>",
  "files": {
    "tests": 0,
    "starting": 0,
    "share": 0,
    "by_rule": { "direct": 0, "subprocess": 0, "stdin": 0, "helper": 0 },
    "stdin_only": 0,
    "by_area": { "cli": { "tests": 0, "starting": 0 } }
  },
  "time": {
    "linux": { "listed": 0, "unlisted": 0, "total_ms": 0, "starting_ms": 0, "share": 0 },
    "windows": { "listed": 0, "unlisted": 0, "total_ms": 0, "starting_ms": 0, "share": 0 }
  },
  "repeat": {
    "outer": 0,
    "candidates": [["<outer test file>", "<core test file>"]],
    "sample": [{ "outer": "", "core": "", "verdict": "repeats", "reason": "" }],
    "judged": { "repeats": 0, "mixed": 0, "surface": 0 },
    "estimate": { "low": 0, "high": 0 }
  }
}
```

`by_area` has all five areas. The file share is `starting / tests` and each platform share is `starting_ms / total_ms`. Round each to three decimals and use 0 for a zero divisor. `stdin_only` counts the test files for which the rule `stdin` holds and no other.

**Outer test files** are the test files under `tests/cli` and `tests/mcp`; `outer` is their number. **The name key** of a test file is its base name without `.test.ts`, then without a leading `brain-`, then without one trailing `-cli`, `-tool`, `-tools`, `-mcp`, `-verb`, `-command` or `-reach`. An outer test file is a **candidate** when a test file under `tests/core` has the same name key; its pair is the first such file in path order.

**The sample** is taken from the candidates in path order: all of them when there are 20 or fewer, otherwise the 20 at the positions `floor(i * n / 20)` for `i` from 0 to 19, where `n` is the number of candidates. Each sample entry carries a verdict that cannot be derived from names, so it is written after reading both files:

| Verdict | Meaning |
| --- | --- |
| `repeats` | every case of the outer file asserts a result that the paired core file asserts as well |
| `surface` | the cases assert only what the surface adds: arguments, exit codes, output format, wiring, reach |
| `mixed` | some cases of each kind |
| `unjudged` | not read yet |

Reuse a verdict and reason only for an identical `outer` and `core` pair in the previous sample. A new pair, including a changed core path for the same outer file, receives `unjudged` and an empty reason. `judged` counts each of the three completed verdicts. With `size` equal to the sample length, determine `estimate` in this order.

1. If `size === 0`, return `{ "low": 0, "high": 0 }`.
2. If any verdict is `unjudged`, return `null`.
3. Otherwise `low = round(n * repeats / size)` and `high = round(n * (repeats + mixed) / size)`.

The recorded baseline covers the final tree after the conversions in Decision 6. It holds no `unjudged` entry and every reason has at least 20 characters. It is a dated record. No test and no gate compares it with a fresh measurement, so a later pull request that adds a test does not touch it; a later change that wants a new record runs `bun run outer-tests:measure --write`.

### Decision 6. The converted test files

| File under `tests/cli/` | Run in process | Keep as CLI children |
| --- | --- | --- |
| `mcp-scope-arg.test.ts` | Remove every `stdin: ""`. | The case `--scope writer starts the server and answers tools/list` sends initialization and list frames on stdin. |
| `discipline-report.test.ts` | Remove every `subprocess: true`. | None |
| `store-partition.test.ts` | Remove every `stdin: ""`. | None |
| `mcp-writer-probe.test.ts` | Remove every `stdin: ""`. | Both runs with request frames, one for `--writer-only` alone and one with `--scope writer`. |
| `mcp-harness-flag.test.ts` | Remove every `stdin: ""`. Run the two invalid flag checks sequentially. Only `no harness option matches no harness file` moves from `servedContext` to `mcpHarness`. | Both `--harness and the launch directory select their files` and `--host-target is the harness when --harness is absent` exercise real CLI forwarding to `brain_context` over stdio. |

1. Keep every case title, order, timeout and behavioural assertion.
2. Preserve the passing test and `expect()` counts per file. In the no-option case replace the reply-line assertion with a successful tool outcome assertion. Call `brain_context` without a harness or host target on a vault with the same marker files and verify the harness marker is absent.
3. Keep `tests/cli/store-only-feedback.test.ts` unchanged, including `subprocess: true` on feedback (Context 12).
4. Every removal and every retained child in the table is required on every platform. Stop and report the specific case if a required removal fails or a required child is lost. Only the discipline and partition files lose all CLI children. In particular, the scope and writer files still match the `stdin` rule.
5. Each converted file must finish with the test process's standard input held open (Decision 7).

### Decision 7. Proofs

Use synthetic entries, responses and trees in memory or in directories from `tempDirs()`. Keep real user state and tracked files untouched. Only the existing integration cases in Decision 6 need product children. Each test suite must exit 0 when the contract holds and fail on the indicated violations.

#### The run

Run `bun test tests/helpers/in-process-cli.test.ts` in a fresh test process. Check restoration after normal returns, exceptions and intercepted exits. Each row exercises `runInProcess`.

| Entry | Asserts |
| --- | --- |
| sets a variable on `process.env`, then replaces `process.env` with a new object | afterwards `process.env` is the object it was before, and the variable is not set on it |
| reads a variable of `options.env` and prints it | `stdout` holds the value; the variable is not set in the test process |
| changes the working directory to a temporary directory | afterwards the working directory is what it was before |
| writes to both streams, then replaces `process.stdout.write` | `stdout` and `stderr` hold the texts; afterwards both writers are the functions they were before |
| writes a line, then calls `process.exit(7)` | `returncode` is 7; `stdout` holds the line; `stderr` is the empty string; the test process is alive; afterwards `process.exit` is the function it was before |
| calls `process.exit(3)` inside `try` with a `catch` that ignores everything, then returns 0 | `returncode` is 3 |
| sets `process.exitCode` to 4 and calls `process.exit()` | `returncode` is 4; afterwards `process.exitCode` is what it was before |
| sets `process.exitCode` to 5 and calls `process.exit(0)` | `returncode` is 0 |
| calls `process.exit()` while `process.exitCode` is `undefined` | `returncode` is 0 |
| calls `process.exit(3)` inside `try` with a `catch` that ignores everything, then throws an error | `returncode` is 3; `stderr` holds the message of the error |
| sets `process.exitCode` to 9 and returns 0 | `returncode` is 0; afterwards `process.exitCode` is what it was before |
| adds a listener on each of the six watched events and a duplicate of an earlier registration on one event | the original registrations remain by identity and count, the new ones are gone and `warning` names the six events with the exact removal counts |
| registers a listener and removes it before it returns | `warning` is undefined |
| registers a listener for `exit` and returns | `warning` is undefined; afterwards the listener is still registered after a second clean run too (the test removes it) |
| throws an error | `returncode` is 1; `stderr` holds the message; the environment, the working directory and both writers are restored |
| returns 5 | `returncode` is 5 and `warning` is undefined |

For each refused operation assert `ConcurrentInProcessRunError` and check its `message` for both the attempted and open operations. Use distinct argument lists and labels so that repeating a single name fails.

| Overlap or completion | Required result |
| --- | --- |
| A second run starts during the first. | Reject the second with both JSON argument lists. The first completes. |
| A tool starts during a run, then the reverse in a separate case. | Reject the later operation with the tool label and the run's JSON arguments in both cases. |
| Two `withToolCall` bodies overlap. | Both may resolve. A run is still refused after only one finishes and succeeds after both finish. |
| A `withToolCall` body rejects. | The rejection propagates. The next `runInProcess` succeeds. |
| A run requests a missing directory. | The next run succeeds. |

Verify the lock library in the same fresh test process. With the normal preload, check the actual signal registrations before the first run, through the first acquisition and release of a temporary `proper-lockfile` lock inside the run and afterwards. Check the same handlers by identity, including on a second run, with no `warning`. A count alone could pass with an unrelated handler. If a platform defers registration, apply Decision 2 item 6 and verify the protected handlers survive the first and subsequent runs. Losing an `exit` listener, reporting a permanent hook or leaking a new command signal handler must fail. Without exit interception the `process.exit(7)` case terminates the test process with code 7.

#### The tool call

Run `bun test tests/helpers/in-process-mcp.test.ts`. Dropping a tool-level error flag while handling only JSON-RPC errors must fail.

| Input | Required result |
| --- | --- |
| Default harness, then `brain: false` | Only the default vault has a `Brain` directory. |
| `config: "# marker"` | The file at `configPath` contains the vault line followed by the marker line. |
| Default reach, then `runtime: { reach: TRANSPORT_REACH.remote }` | `server.reach` is `TRANSPORT_REACH.local`, then `TRANSPORT_REACH.remote`. |
| `call("second_brain_status")`, then an unknown tool | The first succeeds with non-empty text. The second resolves with `isError: true`. Both include the original response. |
| `request("tools/list")` with default scope and writer scope | Both lists are non-empty and the writer list is shorter. |
| `request("notifications/initialized")` | The null response causes rejection. |
| `toolOutcome` with a JSON-RPC error | `isError: true`, the message as text and error data as structured content. |
| `toolOutcome` with no `response.error`, `response.result.isError === true`, first content text `"refused"` and no structured content | `isError: true`, `text: "refused"` and `structured: null`. |
| `toolOutcome` with empty content and a structured value | `isError: false`, empty text and the same value. |
| Build and use a harness | The environment object, all nine `GUARDED_ENV` values and the working directory are unchanged. |
| A tool call during a pending CLI entry | Reject with `ConcurrentInProcessRunError` naming the call and the entry arguments. |

#### The measure

Run `bun test tests/scripts/outer-test-measure.test.ts`. Test the calculations on synthetic trees. In particular, dropping the `spawnWithLimit(` token or returning null bounds for an empty sample must fail.

| Synthetic tree | Asserts |
| --- | --- |
| one test file per rule, and one that matches none | each is counted under its rule; the last does not start a process |
| a test file that imports a helper that imports a helper with a start token | counted under `helper` |
| a test file that imports only a key of `NOT_STARTERS`, which itself imports a helper with a start token | not counted |
| a test file whose text holds `respawn(` and `transform(` only | not counted: a token is a whole identifier |
| a test file whose text holds `spawnWithLimit(` and no other token or option | counted under `direct` |
| a test file that imports a helper that calls `spawnWithLimit(` | counted under `helper` |
| two helper files that import each other, neither with a start token, imported by a test file | the walk ends and the test file is not counted |
| one test file that matches only the rule `stdin`, and one that matches `stdin` and `subprocess` | `stdin_only` is 1 and `by_rule.stdin` is 2 |
| the same tree given with backslashes and with a carriage return before every line feed | the same report |
| a `NOT_STARTERS` entry for a missing file, one for a file without a start token, one with a short reason | one problem each, naming the key |
| timing maps that list three of four test files and one path that is no test file | `listed` 3, `unlisted` 1, the foreign path ignored, the share computed from the listed files |
| a timing map with no file listed | `share` is 0 |
| 45 candidates | the sample holds 20 entries at the positions of Decision 5; with 7 candidates it holds all 7 |
| `tests/cli/brain-x-cli.test.ts` beside `tests/core/a/x.test.ts` and `tests/core/b/x.test.ts` | a candidate paired with `tests/core/a/x.test.ts` |
| a previous baseline with a verdict for one sample entry | that verdict and reason are kept; the others are `unjudged` and `estimate` is `null` |
| a previous judged pair with the same `outer` and another `core` | the entry is `unjudged` with an empty reason and `estimate` is `null` |
| a sample of 20 with 5 `repeats`, 5 `mixed` and 10 `surface` over 40 candidates | `estimate` is `{ "low": 10, "high": 20 }` |
| a tree with no candidate | `candidates` and `sample` are empty, `judged` is all 0 and `estimate` is `{ "low": 0, "high": 0 }` |
| a timing file with `version` 2, one without `files`, one with a text as a value | one problem each, naming the timing file |

Exercise the actual CLI from a temporary working directory with `bun <absolute-path-to-scripts/outer-test-measure.ts>`, both with and without `--write`. Supply both excluded helpers with start tokens and both valid timing files. Check exit 0 and one JSON report on stdout or the equivalent saved report respectively. In separate fixtures change one timing file to version 2, omit `files`, or use a string for milliseconds. Also test a missing excluded helper. Each failure must exit 1, identify the offending file on stderr, produce empty stdout and leave the baseline absent or byte-for-byte unchanged. A diagnostic accompanied by exit 0 fails this check.

Check the saved baseline independently of the live tree. The area totals must add up to `files.tests` and `files.starting`, each rule count must fit within `files.starting`, and all shares must match Decision 5. Recompute the sample from the recorded candidates. Require completed verdicts, reasons of at least 20 characters and matching `judged` and `estimate`. The same check must reject an in-memory copy with one area count increased.

#### The conversions

For each path in Decision 6 run `bun test <file>` three times before and three times after conversion. Record the passing test count, expectation count and lowest wall-clock time on each side. Check the retained paths as well as the counts. In particular, losing CLI forwarding of `--host-target cursor` must still fail the harness marker assertion.

Run the following command once per converted file in a shell with single-quoted strings, including PowerShell. Substitute the actual path for `<file>`. The pipe stays open and unwritten until the test exits. The timer bounds even a synchronous read waiting for EOF.

```sh
bun -e 'const start = Date.now(); const p = Bun.spawn([process.execPath, "test", process.argv[1]], { stdin: "pipe", stdout: "inherit", stderr: "inherit" }); const timer = setTimeout(() => p.kill("SIGKILL"), 20000); const code = await p.exited; clearTimeout(timer); const ms = Date.now() - start; console.error(ms + " ms"); process.exit(ms >= 20000 ? 1 : code);' <file>
```

Require exit 0, unchanged counts and elapsed time near the fastest ordinary post-conversion run on the same machine, defined here as at most twice that time plus two seconds and always below 20 seconds. A test waiting for EOF must time out and fail. The wrapper must return immediately on normal completion.

### Decision 8. Shared files and scope

Preserve unrelated package scripts and the subprocess path of `runCli`. The measure is outside the published package. No workflow compares the baseline to a new report. There is no version, changelog or catalogue change.

New test files initially receive the median shard weight. If a new file exceeds 5000 milliseconds on a platform's CI shards, refresh only that platform's timing file with `.github/scripts/linux-timings.sh <run-id>` or `.github/scripts/windows-timings.sh <run-id>`. Leave converted timings to the normal refresh. Measure the final tree after any timing refresh.

## Risks / Trade-offs

1. `tests/helpers/run-cli.ts` is used by 356 test files. The delegation changes how every in-process run ends; the full suite on Linux and on the Windows shards is the proof that none depended on a leaked exit code or listener.
2. Removing a listener a command left may hide a product defect. `warning` names it, so a test that cares can assert on it. Listeners for `exit` are left alone, so a command that registers one on every run grows their number in the test process; the listeners of that kind in the product are registered once per process ("Context" item 3).
3. The measure counts by text. A start token in a comment counts, and a process started through a name the rules do not know is missed. The rules are simple so that the number means the same on every tree.
4. The repetition estimate rests on 20 judged files and a pairing by name; it sizes the later work and decides nothing by itself.
5. The baseline goes stale by design. Its date says when it was true.
6. The in-process tool call does not pass through the stdio transport. Two cases of `tests/cli/mcp-harness-flag.test.ts` keep a child, because there the forwarding of the command line is the subject. The converted third case, with no harness option, no longer sees a command line that would invent one; the server side of it is what stays proven.
