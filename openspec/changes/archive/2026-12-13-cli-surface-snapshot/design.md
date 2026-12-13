# Design

## Context

Facts about the tree this change is written against. Counts go stale; they explain the design, and a count that has drifted is re-measured and recorded, never a reason to stop (see `tasks.md`).

1. `src/cli/command-manifest.ts` exports `CLI_COMMAND_MANIFEST` and `manifestForJson()`. The second returns the first with the inherited `json` flag added to every command that does not declare a flag named `json` itself. A command has the fields `name`, `summary`, and optionally `flags`, `commands` and `runnable` (only ever `true`). A flag has `name`, `type` (`boolean`, `string` or `string-array`) and optionally `inherited` (only ever `true`). The root has `command` (`o2b`), `flags` and `commands`.
2. Measured through `manifestForJson()`: 30 top-level commands, 391 commands at all levels, the deepest at level 4, 12 of them runnable, 730 declared flags and 290 inherited ones. Every command and flag name matches `^[a-z0-9][a-z0-9-]*$`, no command holds two flags of one name, and no summary holds a line break, leading or trailing white space or a character beyond ASCII.
3. `src/cli/help-render.ts` exports `renderHelp()` (the complete index: about 46 kilobytes, 674 lines) and `renderUsage()` (the short text for a missing or unknown command: 386 bytes). Both are pure functions of the manifest and end with a line feed. The command line writes the return value of `renderHelp()` for `o2b help` and `o2b --help`, the return value of `renderUsage()` for a missing or unknown command, and `JSON.stringify(manifestForJson(), null, 2)` for `o2b help --json`.
4. What already holds the surface (see `brainstorm.md` "Related work"): `tests/cli/manifest-completeness.test.ts` (dispatchers against manifest), `tests/cli/help-surface-parity.test.ts` (the printed help parsed back into commands, summaries and flags, and the parsed `help --json`, against the manifest), `tests/cli/manifest-runnable.test.ts` (the `runnable` field against behaviour), `tests/cli/completions.test.ts` (completions against manifest), and `bun run catalog:check` (every coverable command in exactly one feature). All of them compare parts of the current tree with each other; none compares with a recorded state. None of them compares printed bytes with renderer output.
5. `tests/contract/` exists and holds one test file. The directory `tests/contract/snapshots/` does not exist in the tree this change was written against; the change `mcp-surface-snapshot` creates the same directory for its own files, and either of the two may merge first. No test in the repository uses the snapshot matcher of the test runner.
6. `bun run fmt:check` formats `**/*.{ts,js,json}`. A file with the extension `.txt` is not formatted. `.gitattributes` gives every text file line feeds in every checkout.
7. Scripts with a write form and a check form that share one code path, with a run function that takes a root and output sinks: `scripts/link-ratchet.ts`. Tests import scripts directly (`tests/scripts/link-ratchet.test.ts`, `tests/cli/manifest-runnable.test.ts`).
8. `CLAUDE.md` has one section per topic. Its sections in order: "Versioning", "Codex plugin mirrors", "Feature catalog", "Module conventions", "Hermes plugin schemas", "Windows test shards", "Languages", "Git hooks". The change `mcp-surface-snapshot` adds a section "MCP surface snapshot" between "Hermes plugin schemas" and "Windows test shards"; it does not touch the place this change edits.
9. Rendering the manifest and both help texts in process takes a few milliseconds. A test file the timing files do not list weighs the median, a few hundred milliseconds.
10. `tests/helpers/temp-dir.ts` exports `tempDirs()`, the factory for temporary directories that a test file is guaranteed to remove.

## Goals / Non-Goals

**Goals:**

1. A recorded state of the whole command tree: the name of the root command and its flags, and every command and subcommand in manifest order with its summary, whether it is runnable, and its flags in order with type and the inherited mark.
2. A recorded state of the exact return values of the two help renderers.
3. A test that fails on any byte of difference and states the file, the first differing line and the update command.
4. One update command that rewrites the files from the code.
5. A check cheap enough for every pull request on Linux and on the Windows shards: in process, no child process, no file written outside a temporary directory.

**Non-Goals:**

1. The bytes a started process prints. The record is of what `renderHelp()` and `renderUsage()` return; that the command line prints those values unchanged is not proven here. `tests/cli/help-surface-parity.test.ts` holds the content of the printed help to the manifest; a byte comparison with process output needs process starts and is left to a later change.
2. Exit codes of commands and the usage text single commands print for `--help`. They are written by hand in about a hundred files and are reached only by running each command.
3. Whether a command accepts the flags the manifest declares for it.
4. Snapshot files of the shell completion scripts.
5. Positional arguments and environment variables.
6. Any change under `src/`, to the existing tests of the manifest, to `package.json` or to `docs/catalog/`, or to `.github/` apart from `.github/windows-test-timings.json` when Decision 7 item 1 requires it.

## Decisions

### Decision 1. Files

| Path | Kind | Holds |
| --- | --- | --- |
| `scripts/cli-surface.ts` | new | the renderer, the snapshot table, the run function and the entry |
| `tests/contract/cli-surface.test.ts` | new | the test |
| `tests/contract/snapshots/cli-surface.txt` | new, generated | the command tree (Decision 2) |
| `tests/contract/snapshots/cli-help.txt` | new, generated | the return value of `renderHelp()` |
| `tests/contract/snapshots/cli-usage.txt` | new, generated | the return value of `renderUsage()` |
| `CLAUDE.md` | edited | one new section (Decision 6) |

No other deliverable changes, apart from `.github/windows-test-timings.json` when Decision 7 item 1 requires it. The directory `tests/contract/snapshots/` is created when it does not exist; when another change created it first, its files are left alone.

Relation to the change `mcp-surface-snapshot`: the two have independent scripts, tests and generated files, so neither reads or writes a file of the other. They do meet in two shared files: both add a section to `CLAUDE.md`, at different anchors that do not touch, and either may fold a timing into `.github/windows-test-timings.json`, where the later one is rebased on the latest base and the timing script is run again so that both entries are kept. With that, they merge in either order and each holds whichever comes first.

### Decision 2. The format of `cli-surface.txt`

The file is text in UTF-8 with line feeds and ends with exactly one line feed. It has no blank line.

1. Two header lines, exactly:

   ```
   # Open Second Brain command surface, as `o2b help --json` reports it.
   # Generated by `bun run scripts/cli-surface.ts`; never edit by hand.
   ```

2. The root block: a line that holds the value of the field `command` of the root, then one line per root flag in manifest order.
3. One block per command, depth first in manifest order: a command, then its subcommands, then its next sibling. The first line of a block is the path of the command, its names from the top level down joined by single spaces (`status`, `brain pulse watch`), with no indent.
4. Under the path, each indented by two spaces and in this order: a line `runnable` when the command has `runnable`; a line `summary <text>` with the summary exactly as the manifest holds it; one line per flag in the order `manifestForJson()` gives them.
5. A flag line is `flag --<name> <type>` and ends with ` inherited` when the flag has `inherited`.

An example of the form (the content is an illustration):

```
o2b
  flag --json boolean inherited
  flag --version boolean
status
  summary Show Open Second Brain configuration status
  flag --config string
  flag --vault string
  flag --json boolean inherited
doctor
  runnable
  summary Run health checks on vault, config, and plugins
  flag --vault string
  flag --json boolean inherited
doctor selftest
  summary Init, index, write, search and concurrent writes on a throwaway vault and search store
  flag --json boolean inherited
```

The renderer refuses, by throwing an error whose message holds the path of the offender, anything the format cannot state without loss. The path is `<root>` for the root, the command path for a command, and the command path followed by ` --<name>` for a flag.

| Offender | Refused when |
| --- | --- |
| the root | it has a field other than `command`, `flags`, `commands`; `command` does not match `^[a-z0-9][a-z0-9-]*$` |
| a command | it has a field other than `name`, `summary`, `flags`, `commands`, `runnable`; `name` does not match `^[a-z0-9][a-z0-9-]*$`; `summary` is empty, holds only white space, starts or ends with white space, or holds a line feed or a carriage return; `runnable` is present with a value other than `true` |
| a flag | it has a field other than `name`, `type`, `inherited`; `name` does not match `^[a-z0-9][a-z0-9-]*$`; `type` is not `boolean`, `string` or `string-array`; `inherited` is present with a value other than `true` |

A new field of the manifest therefore fails the test until the format is extended in the same change.

### Decision 3. The script

`scripts/cli-surface.ts` exports:

```ts
export const CLI_SURFACE_UPDATE_COMMAND = "bun run scripts/cli-surface.ts";

export function renderCliSurface(root?: CliRootManifest): string;

export interface CliSurfaceSnapshot {
  readonly path: string;
  readonly render: () => string;
}

export const CLI_SURFACE_SNAPSHOTS: ReadonlyArray<CliSurfaceSnapshot>;

export interface CliSurfaceRunOptions {
  readonly root: string;
  readonly check: boolean;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly snapshots?: ReadonlyArray<CliSurfaceSnapshot>;
}

export function runCliSurface(options: CliSurfaceRunOptions): number;
```

1. `renderCliSurface` renders the format of Decision 2 from its argument, `manifestForJson()` when none is given.
2. `CLI_SURFACE_SNAPSHOTS` has three entries, in this order: `tests/contract/snapshots/cli-surface.txt` with `renderCliSurface`, `cli-help.txt` with `renderHelp`, `cli-usage.txt` with `renderUsage`. Paths are relative to the repository root with forward slashes.
3. `runCliSurface` renders each snapshot of `options.snapshots` (`CLI_SURFACE_SNAPSHOTS` when absent) once and compares it with the file under `options.root`. The parameter exists so that a test can run the same comparison with a renderer over a manifest it builds itself. The comparison is the same code in both forms.
   - Comparison. The rendered text is encoded as UTF-8 and compared with the bytes of the file. The two are the same only when the bytes are equal; nothing is decoded to decide it.
   - Write form (`check` false): a file that is missing or differs is written with the encoded bytes (its directory is created when missing), and a line `wrote <path>` goes to stdout; an unchanged file is left alone and a line `unchanged <path>` goes to stdout. Returns 0.
   - Check form (`check` true): nothing is written. Each file that is not the same gets exactly one of three diagnostics on stderr. A file that does not exist: `<path>: missing`. A file whose bytes are not valid UTF-8 (a decoder in fatal mode rejects them): `<path>: not valid UTF-8`. Any other file that differs: `<path>: differs at line <n>`, then `  recorded: <line of the file>` and `  rendered: <line the code renders>`, by the line rule below. After the files, when any was not the same, one line: `The command surface differs from its snapshot. If the change is intended, run: bun run scripts/cli-surface.ts and commit the snapshot files.` Returns 1 when any file was not the same, else 0.
   - The line rule, used only for the diagnostic of two valid texts with different bytes. Each text is cut into lines after at most one final line feed is removed from it, and the lines are compared by position, counted from 1. The first position at which the two lines differ, or at which one side has no line, is `<n>`; a side that has no line at that position is printed as `<end of file>`. When all lines are equal, the texts differ only in the final line feed: `<n>` is the number of lines plus 1, the side that ends with a line feed is printed as `<final line feed>` and the other as `<end of file>`. A carriage return is an ordinary character of a line, so a file checked out with other line ends differs at line 1.
   - `<path>` in every message is the path of the snapshot relative to the repository root with forward slashes, on every platform; the file is opened through `join(options.root, ...)` of the platform.
4. The entry, guarded by `import.meta.main`, calls `runCliSurface` with the repository root (the parent of the script's directory), `check` true when the arguments hold `--check`, and the process streams, and exits with the returned code. An argument other than `--check` prints a usage line to stderr and exits with code 2.
5. The script imports `manifestForJson` and the manifest types from `src/cli/command-manifest.ts` and `renderHelp` and `renderUsage` from `src/cli/help-render.ts`, and nothing else from `src/`.

### Decision 4. The test

`tests/contract/cli-surface.test.ts` runs in process, starts no child process and writes only below directories from `tempDirs()`. "The small manifest" below is one root built in the test: command `o2b`, two root flags, a plain command with two flags, a runnable command with one subcommand, one inherited flag.

| Case | Asserts |
| --- | --- |
| the recorded command surface matches the code | `runCliSurface` with the repository root and `check` true returns 0; on failure the assertion message is the captured stderr text |
| the snapshot is not vacuous | the number of lines of `cli-surface.txt` that are not empty and do not start with a space or `#` equals 1 plus the number of commands counted by a walk of `manifestForJson()` written in the test; that number is above 100 |
| the help records are the renderer outputs | the bytes of `cli-help.txt` equal the UTF-8 encoding of `renderHelp()` and those of `cli-usage.txt` that of `renderUsage()`; both end with a line feed |
| a small manifest renders to the documented form | `renderCliSurface` of the small manifest equals a literal string written in the test |
| order is kept | the small manifest with two commands swapped renders a different string |
| the root command is rendered | the small manifest with only `command` changed to `brain2` renders a text whose third line is `brain2` and that differs from the original in that line only |
| a manifest the format cannot hold is refused (one case per row of this list, table-driven; each asserts that `renderCliSurface` throws and that the message holds the stated path) | root with an extra field (`<root>`); root `command` with a space (`<root>`); command with an extra field (its path); command name with a space (its parent path or `<root>`, then the name as given); summary with a line feed, empty summary, summary of spaces only, summary with a trailing space (the command path); `runnable` set to `false` (the command path); flag with an extra field, flag name with an upper-case letter, flag type `number`, `inherited` set to `false` (the command path followed by ` --<name>`) |
| the write form creates the files | on an empty temporary root the write form returns 0 and the three files exist with the encoded rendered content |
| the check form passes on what the write form wrote | check on that root returns 0 and stderr is empty |
| a changed summary in the manifest fails the check | on a temporary root that the write form filled, check with `snapshots` set to one entry for `tests/contract/snapshots/cli-surface.txt` whose renderer is `renderCliSurface` over a copy of `manifestForJson()` with one summary changed returns 1, and stderr holds that path, `differs at line`, the line number of that summary and `bun run scripts/cli-surface.ts` |
| a changed line fails the check | after one line of `cli-surface.txt` in the temporary root is replaced, check returns 1 and stderr holds the path with forward slashes, `differs at line` and the right line number |
| a missing file fails the check | after `cli-help.txt` is removed, check returns 1 and stderr holds `cli-help.txt: missing` and no `differs at line` for that file |
| a truncated file fails the check | after the last line of `cli-usage.txt` is removed while the text still ends with a line feed, check returns 1 and the `recorded:` line of stderr holds `<end of file>` |
| a missing final line feed fails the check | after only the final line feed of `cli-help.txt` is removed, check returns 1; the reported line number is the number of lines plus 1, the `recorded:` line holds `<end of file>` and the `rendered:` line holds `<final line feed>` |
| bytes that are not UTF-8 fail the check | after the byte 0xFF is appended to `cli-usage.txt`, check returns 1 and stderr holds `cli-usage.txt: not valid UTF-8` |
| the check form writes nothing | after a failing check the bytes of the files of the temporary root are unchanged |

The first case is the gate. The others prove that the gate can fail; none of them edits a tracked file.

### Decision 5. The update command

The update command is `bun run scripts/cli-surface.ts`. It is run from the repository root, rewrites the three files and prints which of them changed. `bun run scripts/cli-surface.ts --check` is the same comparison without writing, for use outside the test suite. No `package.json` script is added and no CI step: the test is the gate, and it runs wherever the suite runs.

A pull request that changes the manifest or the help renderer on purpose runs the update command and commits the snapshot files with the change. The diff of the snapshot is then the statement of what changed for users.

### Decision 6. The section in `CLAUDE.md`

`CLAUDE.md` gains this section, placed directly after the section "Feature catalog" and before "Module conventions":

````markdown
## CLI surface snapshot

`tests/contract/snapshots/cli-surface.txt` records the whole command
surface (every command and subcommand in manifest order, its summary,
its flags and their types), and `cli-help.txt` and `cli-usage.txt` beside
it record what the help renderers return for `o2b help` and for the short
usage. `tests/contract/cli-surface.test.ts` fails on any difference from
what `src/cli/command-manifest.ts` and `src/cli/help-render.ts` produce.
After an intended change to the command surface, run:

```
bun run scripts/cli-surface.ts
```

and commit the changed snapshot files in the same pull request. Never
edit them by hand. A snapshot diff that was not intended is a change of
the surface to undo, not a file to regenerate.
````

No other part of `CLAUDE.md` changes. The anchor holds whether or not the section "MCP surface snapshot" of the change `mcp-surface-snapshot` is already in the file: that section lies after "Hermes plugin schemas".

### Decision 7. Cost, changelog and version

1. The test file runs within 1000 milliseconds on Linux. It adds no process start, so no timing file is expected to change. If the Windows shards of the pull request report the new test file above 5000 milliseconds, the run is folded into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>` as `CLAUDE.md` "Windows test shards" says, and the changed timing file is part of the pull request; that is the only case in which a file under `.github/` changes.
2. No version bump and no release heading. No line under `## [Unreleased]` of `CHANGELOG.md`: that section lists what a user of the product can observe, and this change adds a test and a development script.
3. No entry in `docs/catalog/`: no command, tool, hook, skill or setting is added.

## Risks / Trade-offs

1. Every change of the command surface now touches a snapshot file, and two branches that add commands at the same place of the manifest conflict in the snapshot as they do in the manifest. Accepted: the conflict is resolved by running the update command after the merge.
2. The snapshot records the manifest and the renderer outputs, not the behaviour of commands and not the bytes a process prints. A command whose handler stops accepting a declared flag, and a printing step that alters the rendered text, are not caught here.
3. The help text is recorded byte for byte, so a change of wording in the banner is a snapshot change. That is the intent: the diff shows it.
4. Regenerating the files to silence a failing test hides an unintended change of the surface. The section in `CLAUDE.md` and the failure text state when regeneration is right.
