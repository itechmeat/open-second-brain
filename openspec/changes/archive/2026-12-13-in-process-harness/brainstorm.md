# Brainstorm

## Problem

Give tests a way to run a command and a tool call inside the test process that is safe for the process (environment, working directory, exit), and record how much of the suite the process-starting tests are and how many outer tests repeat core behaviour. Specify only what the test helpers do not already do.

## Related work

1. `tests/helpers/run-cli.ts` already runs a command in the test process by default: it swaps the environment, the working directory and both output writers, calls `main` of `src/cli/main.ts`, restores them, and refuses a second run while one is open. `runCli` starts a child for `subprocess: true` or any supplied `stdin`. The separate `spawnWithLimit` export always starts a child.
2. About 180 test files build `new MCPServer(...)` on a temporary vault and call `callTool` or `handleRequest` directly, each with its own small wrapper. `tests/helpers/test-vault.ts` makes a vault and points `OPEN_SECOND_BRAIN_CONFIG` at it until `cleanup`.
3. The preload `tests/setup.ts` fails a test that leaves one of nine location variables changed (`tests/helpers/env-leak-guard.ts`).
4. `tests/helpers/fresh-process.ts`, `tests/helpers/cli-timeout.ts` and `tests/helpers/temp-dir.ts` are the helpers for a fresh process, the spawn timeout and temporary directories.
5. The timing files `.github/linux-test-timings.json` and `.github/windows-test-timings.json` hold recorded file times in milliseconds and can omit newer tests.
6. The search writer and sync lock install permanent `exit` listeners only once. Cleanup must preserve these hooks and the signal handlers of the lock library.

## Doubts

1. What "safe" can mean. The environment and the working directory belong to the process, so two runs can never overlap; the existing refusal is honest and a queue would only hide that a test body runs beside a swapped environment.
2. What is still unguarded. A command that calls `process.exit` in the test process ends the test run. A command that sets `process.exitCode` or leaves a listener for `uncaughtException` or a signal changes how the test run ends later.
3. How to prove a guard. The real command line has no command that exits, leaks a listener or throws on request. The run needs the entry function as a parameter so that small synthetic entries can do each of these.
4. Standard input. A `stdin` text forces a child today, and it is the most common reason for one in the command tests. The product reads standard input in three ways (`Bun.stdin.stream()`, `readFileSync(0)`, `process.stdin`), and none can be fed in the test process without a seam in the product or a replaced runtime global.
5. Module-level state. A module can cache a home directory at load time or remember a store switch. Tests of fresh-process behaviour need a child even when their in-process assertions pass.
6. The server object. Whether a tool call needs any process-wide variable when the vault and the configuration path are passed to the constructor. The existing tests suggest it does not for vault-backed tools.
7. Whether a tool call may run while a command run has swapped the environment. It would read the wrong locations.
8. What "starts a process" means for a measure. Count direct calls including `spawnWithLimit(`, the two `runCli` options and reachable helpers. Following the run helper or the Windows probe through timeout imports would count files that use only in-process commands or timeout constants.
9. How to estimate repetition. No program can tell whether an outer test asserts core behaviour or surface behaviour. A name pairing gives candidates; only reading gives a verdict.
10. Windows: paths of a directory scan, and whether the measure may depend on the platform.

## Approaches considered

1. **A new harness beside `runCli`.** Two in-process runners with two locks would overlap each other. Rejected: one core, used by `runCli`.
2. **Queue overlapping runs.** Rejected (doubt 1).
3. **Feed standard input in the test process** by replacing `Bun.stdin` and `process.stdin`. It covers two of the three reading ways and depends on the runtime letting a global be replaced. Rejected for this change; the measure reports how many files start a process only for it.
4. **Capture `console` output.** The product writes through `console` in six files under `src/core/search` and `src/core/brain`; the run helper never captured it and no test relies on it. Left as it is.
5. **A run-time measure** that counts process starts while the suite runs. Exact, but it costs a full run and cannot be recomputed from a tree. Rejected in favour of rules over file text, which give the same number on every platform.
6. **A repetition number from name pairing alone.** It would call a file a repetition because of its name. Chosen: pairing gives candidates, a fixed sample of them is judged by reading, and the estimate is the candidate count scaled by the sample.
7. **A gate on the baseline.** The baseline is a dated record; a gate would fail every pull request that adds a test. Rejected.

## Decision

One core for the in-process command run with the entry function as a parameter, used by `runCli`, with three added guarantees (exit, exit code, listeners) and one shared rule that a command run and a tool call never overlap. One helper for a server object on a temporary vault that changes no process-wide state. One measure script with pure functions, rules over file text, and a recorded baseline whose repetition estimate rests on a judged sample. Five named test files converted as the proof.

## Rejected

1. Standard input in the test process, and any change under `src/`.
2. A conversion of more than the five named files.
3. Hook tests: a hook is a program that reads standard input.
4. A CI step, a pre-commit line or a `CLAUDE.md` section.
5. A `CHANGELOG.md` entry: nothing a user can observe changes.
