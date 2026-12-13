# in-process-harness Specification

## Purpose

The Open Second Brain test helpers isolate CLI commands and MCP calls. A separate measure records how often tests start processes and estimates how much outer coverage repeats core tests.

## Requirements

### Requirement: In-process commands restore the environment, streams and exit state

The in-process command helper SHALL return the exit code and captured standard output and error. After a return, throw, rejection or intercepted exit it SHALL restore the original environment object, working directory when still present, stream writers, `process.exit` and `process.exitCode`.

#### Scenario: A command changes the environment and the working directory

- **WHEN** a command sets a variable, replaces the environment object and changes the working directory
- **THEN** after the run the environment is the object it was before, without that variable, and the working directory is what it was before

#### Scenario: A command sets the exit code of the process

- **WHEN** a command sets the exit code of the process and returns
- **THEN** after the run the exit code of the process is what it was before, and the result carries the code the command returned

### Requirement: Cleanup preserves process-lifetime listeners

Listener cleanup SHALL watch exactly `beforeExit`, `uncaughtException`, `unhandledRejection`, `SIGINT`, `SIGTERM` and `SIGHUP`. It SHALL remove leftover command registrations, preserve existing registrations and permanent lock-library handlers, and report only removals in `warning` by event and count. It SHALL leave `exit` listeners untouched.

#### Scenario: A command leaves a listener

- **WHEN** a command registers a listener for a watched process event and returns without removing it
- **THEN** the listener is removed, the result names the event, and a listener registered before the run stays

#### Scenario: A listener for the exit of the process stays

- **WHEN** a command installs a permanent `exit` listener on first use
- **THEN** the listener survives subsequent runs and causes no warning

#### Scenario: First lock in a fresh test process

- **WHEN** a run acquires and releases the first temporary lock
- **THEN** the permanent signal handlers of `proper-lockfile` and `signal-exit` survive that run and the next without a warning

### Requirement: A command that asks the process to exit ends the run only

A call of the exit function while a run is open SHALL NOT end the test process and SHALL NOT return to its caller. The result SHALL carry the code of the first such call, whatever the command does afterwards, together with the output written before it. That code SHALL be the argument of the call when it is a number, else the exit code of the process at that moment when that is a number, else 0. The interruption itself SHALL write nothing to the captured output.

#### Scenario: A command exits with a code

- **WHEN** a command writes a line and exits with code 7
- **THEN** the test process goes on, the result has exit code 7, holds the line and has empty standard error

#### Scenario: An exit with code 0 over a set exit code

- **WHEN** a command sets the exit code of the process to 5 and exits with code 0
- **THEN** the result has exit code 0

#### Scenario: No explicit or inherited exit code

- **WHEN** the command calls `process.exit()` with `process.exitCode` undefined
- **THEN** the result has exit code 0

#### Scenario: The exit is swallowed

- **WHEN** a command exits with code 3 inside a block that catches everything and then returns 0
- **THEN** the result has exit code 3

#### Scenario: An error after a swallowed exit

- **WHEN** a command exits with code 3 inside a block that catches everything and then throws an error
- **THEN** the result has exit code 3 and its standard error holds the message of the error

### Requirement: In-process runs and tool calls never overlap

A command run SHALL reject while a command or tool call is active. A tool call SHALL reject while a command is active. Each `ConcurrentInProcessRunError` message SHALL identify both the attempted and the active operations by JSON argument list or tool label. Tool calls MAY overlap each other. Each operation SHALL release its own guard on every outcome.

#### Scenario: Two runs at once

- **WHEN** a second run starts before the first has closed
- **THEN** the second is refused by an error whose message holds the arguments of both runs, and the first completes

#### Scenario: A tool call during a run

- **WHEN** a tool call is made while a command run is open
- **THEN** the error message contains the attempted tool label and the open run's arguments

#### Scenario: A run during overlapping tool calls

- **WHEN** one of two calls finishes and a command starts while the other remains active
- **THEN** the error message names the command arguments and the pending call, and the command can run once both calls finish

#### Scenario: A tool call that fails

- **WHEN** a tool call rejects and a command run starts afterwards
- **THEN** the run is accepted

### Requirement: The existing command helper keeps its contract

`runCli` SHALL preserve its signature, options and result shape. It SHALL start a child for `subprocess: true` or any supplied `stdin`, including the empty string. Other commands SHALL use the guarded in-process run.

#### Scenario: An existing test

- **WHEN** a test file that calls the command helper is run with no edit
- **THEN** it passes as before

### Requirement: A tool call runs on a server object over a temporary vault

`mcpHarness` SHALL build a server over a temporary vault and config file without changing the environment or working directory. It SHALL append `options.config` after the vault line, default to local reach and honour an explicit runtime reach. It SHALL support requests and tool calls and return the original response, failure flag, text and structured content for each tool outcome.

#### Scenario: Configuration and reach

- **WHEN** the harness receives a configuration marker and no reach override
- **THEN** the marker follows the vault line and the server uses local reach
- **AND** a second harness with a remote reach override uses remote reach

#### Scenario: A tool answers

- **WHEN** a test calls a tool by name on the harness
- **THEN** it receives the outcome of that tool with no process started

#### Scenario: A tool reports an error in its result

- **WHEN** a response has no JSON-RPC error but its result has `isError: true`, text `"refused"` and no structured content
- **THEN** the outcome has `isError: true`, `text: "refused"` and `structured: null`

#### Scenario: A tool that does not exist

- **WHEN** a test calls a name the server does not know
- **THEN** the outcome reports a failure and nothing throws

#### Scenario: The process after a harness

- **WHEN** a harness was built and called
- **THEN** the environment object, the guarded location variables and the working directory are unchanged

### Requirement: Every guarantee is proven with inputs written for the proof

The new isolation tests SHALL exercise the guards with synthetic entries and responses. The measurement tests SHALL exercise each rule on a synthetic tree. These tests SHALL neither edit tracked files nor start the product in a child.

#### Scenario: A guard is removed

- **WHEN** the in-process run stops restoring one item of process state
- **THEN** the case for that item fails

### Requirement: The tests that start a process are measured by rule

The script SHALL classify test files using start tokens, explicit subprocess requests, `runCli` input and reachable helper text. It SHALL skip verified exclusions and count `spawnWithLimit(` at its call site. It SHALL report distinct starting files, counts per rule and area, and time shares and unlisted file counts for Linux and Windows. For the same inputs and date the report SHALL be identical across platforms.

#### Scenario: A process started through a helper

- **WHEN** a test file imports a helper file that imports another helper file that starts a process
- **THEN** the test file is counted

#### Scenario: Direct and indirect calls to spawnWithLimit

- **WHEN** one test calls `spawnWithLimit(` and another imports a helper calling it, without `stdin` or `subprocess` options
- **THEN** the first counts under `direct` and the second under `helper`

#### Scenario: Standard input overlaps another rule

- **WHEN** two files match `stdin` and only one also matches `subprocess`, with no other matches
- **THEN** `by_rule.stdin` is 2 and `stdin_only` is 1

#### Scenario: Helper files that import each other

- **WHEN** a test file imports two helper files that import each other and neither starts a process
- **THEN** the classification ends and the test file is not counted

#### Scenario: A malformed timing file

- **WHEN** a timing file has version 2, lacks `files` or includes a nonnumeric duration
- **THEN** the script exits with code 1, names the file on stderr, leaves stdout empty and creates or changes no baseline

#### Scenario: A stale exclusion

- **WHEN** a helper file on the list of files that are not counted no longer exists or no longer starts a process
- **THEN** the script exits with code 1 and names it

#### Scenario: A Windows checkout

- **WHEN** the tree is read with backslashes in paths and a carriage return before every line feed
- **THEN** the report equals the one of the same tree read on Linux

### Requirement: The repetition of core behaviour is estimated from a judged sample

The script SHALL list the outer test files that have a core test file of the same name key, SHALL select a fixed sample of them by position, and SHALL carry for each sample entry a verdict written after reading both files. The estimate SHALL be the number of candidates scaled by the judged sample, SHALL be `null` while any sample entry is `unjudged`, and SHALL be `{ "low": 0, "high": 0 }` when there are no candidates.

#### Scenario: A verdict is kept

- **WHEN** the measure runs again and the same outer and core paths were judged together in the previous sample
- **THEN** its verdict and reason are kept

#### Scenario: A new sample entry

- **WHEN** the sample holds an entry the previous record did not judge
- **THEN** the entry is marked as not judged and no estimate is given

#### Scenario: The pair of a judged entry changed

- **WHEN** a sample entry has the outer test file of a judged entry of the previous record and another core test file
- **THEN** the verdict resets to `unjudged`, its reason is empty and the estimate is `null`

#### Scenario: No candidate

- **WHEN** no outer test file has a core test file of the same name key
- **THEN** the sample is empty and the estimate is zero at both ends

### Requirement: The baseline is a recorded, consistent result

The repository SHALL hold the result of the measure for the tree of this change as a dated file, with every sample entry judged, in the layout the format check of the repository accepts. A test SHALL fail when that file is in a state the measure cannot produce. No gate SHALL compare the file with a fresh measurement.

#### Scenario: The format check

- **WHEN** the final baseline from `bun run outer-tests:measure --write` is checked with `bun run fmt:check`
- **THEN** the check exits 0, including for short candidate pairs

#### Scenario: A hand edit

- **WHEN** a count of the recorded file is changed by hand so that its sums or shares no longer agree
- **THEN** the test of the recorded file fails

#### Scenario: A later test is added

- **WHEN** a later pull request adds a test file
- **THEN** no check asks it to change the recorded file

### Requirement: The harness is proven on named existing tests

The CLI tests `mcp-scope-arg.test.ts`, `store-partition.test.ts`, `mcp-writer-probe.test.ts` and `mcp-harness-flag.test.ts` SHALL drop all empty `stdin` options. `discipline-report.test.ts` SHALL drop every `subprocess: true` option. Each file SHALL preserve its cases and expectation count and have its run time measured before and after. Converted runs SHALL be independent of standard input.

#### Scenario: Persistence across processes

- **WHEN** `store-only-feedback.test.ts` initializes the store and then records feedback
- **THEN** the feedback command still runs with `subprocess: true` and reads the persisted switch in a fresh process

#### Scenario: Framed standard input

- **WHEN** the writer scope case sends initialization and list frames or either writer probe sends request frames
- **THEN** all three runs still use CLI children

#### Scenario: Equal assertions

- **WHEN** a converted file is run
- **THEN** it reports the same number of passing tests and of expectations as before the conversion

#### Scenario: Standard input stays open

- **WHEN** a converted file is run while standard input is a pipe that stays open
- **THEN** it exits 0 with unchanged counts in under 20 seconds and within twice its fastest ordinary post-conversion time plus two seconds

#### Scenario: Launch options reach the served tool

- **WHEN** `mcp-harness-flag.test.ts` checks `--harness` and the launch directory or the `--host-target` fallback
- **THEN** both cases obtain `brain_context` from the CLI child over stdio
- **AND** only the no-option launch case uses `mcpHarness` to verify that no harness marker appears
