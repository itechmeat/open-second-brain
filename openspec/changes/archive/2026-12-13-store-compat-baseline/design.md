# Design

## Context

Facts about the tree this change is written against. Counts, sizes and timings are today's values; one that has drifted is re-measured and recorded, old and new, and is never a reason to stop (see `tasks.md`).

1. A store is a directory. Its default place is `<vault>/.open-second-brain-store/`. It holds `FORMAT.md` in its root and in each partition, `store.json` in each of the partitions `shared` and `private`, shards `<partition>/<stream>/<device>/<YYYY-MM>.jsonl` (the stream `ledgers` has one more segment, the ledger name), and blobs `<partition>/blobs/<two characters>/<sha256>`. `src/core/store/FORMAT.md` is the contract of the layout; `src/core/store/constants.ts` exports `STORE_STREAMS`, today ten names: `events`, `log`, `ledgers`, `topics`, `settings`, `digests`, `dream-work`, `dream-replay`, `board`, `pulse`.
2. A shard line is `JSON.stringify(record)` and a line feed, with the fields `v`, `id`, `hlc`, `device`, `agent`, `kind`, `scope`, `topic`, `sum`, `body` in this order. `sum` is the SHA-256 of the canonical JSON of `body`. `store.json` is one compact line. A body too large for a line is stored as a blob, whose file name is the SHA-256 of its content. Every writer of the store and of the view writes a line feed, never the line end of the platform.
3. A record `id` is a ULID: 26 characters of the Crockford alphabet, ten for the millisecond and sixteen random (`src/core/store/ulid.ts`). Ids issued by one process within the same millisecond are strictly increasing. No public input of a writer sets an id. `initStore({ root, storeId })` of `src/core/store/store-init.ts` accepts the store id.
4. The low-level `appendRecords` of `src/core/store/appender.ts` takes a clock (`{ now }`); the writers above it take none and read the system clock. `setSystemTime` of `bun:test` fixes the system clock. Probed today with Bun 1.4.5: it also works in a plain `bun` process, outside the test runner. `tests/core/store/dual-write-legacy-bytes.test.ts` is the precedent for a fixed writer sequence under `setSystemTime` with its own `HOME`, state directory, store root and device id, restored afterwards.
5. A fresh install is store-only: probed today, `o2b init`, `o2b brain init` and the first writes leave nothing in the vault but the store. The view folder (default `o2b-memory/`) is written by a view pass (`runViewPass` of `src/core/view/render.ts`).
6. Device-local state lies outside the store, under the state directory of the machine (`stores/<store id>/clock/<device>.json`, `stores/identity.json`, `stores/vault-binding.json` and others). It holds absolute paths, a hash of the store path, a device number and an inode number.
7. A store write from a test runner is refused unless the preload `tests/setup.ts` marked the process (`src/core/store/test-isolation.ts`). A process whose entry file is not a test file is not a test runner, so a script may write a store; it must point every per-user directory at a temporary place itself.
8. The preload gives the test process, and every child that inherits its environment, a sandbox with three switches off: content repairs (`O2B_REPAIRS_OFF=all`), the automatic store migration (`OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION=false`) and the automatic dream (`OPEN_SECOND_BRAIN_DREAM_AUTO=false`); it also sets `OPEN_SECOND_BRAIN_STORE_ROOT` to a directory that does not exist. `tests/e2e/fixtures/update-machine.ts` shows how a test builds the environment of one machine with its own vault, configuration file and state directories, and how it waits for detached children before it removes its scratch directory. `tests/helpers/run-cli.ts` runs the command line in a child process on every platform.
9. Released versions are tags `v<version>`. Probed today for `v2.0.1`, `v2.2.0` and `v2.6.1`: `git archive <tag>` extracted into an empty directory, `bun install --frozen-lockfile` there, and the launcher `scripts/o2b` of that tree ran the six commands of Decision 4 with exit code 0. Each vault then held nine files, all under `.open-second-brain-store/`: three `FORMAT.md`, two `store.json` and the shards `shared/events`, `shared/log`, `shared/settings` and `private/topics` of device `dev-a`; between 324 and 420 kilobytes, of which each `FORMAT.md` is about 100. No file held the path of the machine. `v2.6.4`, the latest tag, was not probed. No tag `v2.6.2` exists.
10. Probed today with the store release 2.2.0 wrote and the current code: `o2b brain repair run --json` exits with 0, `ok` true, and all six rules `converged`; `o2b brain doctor --json` has an empty `errors`; the reads of Decision 5 return the texts; every shard is its earlier bytes followed by new lines; `store.json` and `FORMAT.md` are unchanged; a second repair pass and the reads change no byte of the vault.
11. CI checks out without tags and without history, so no test can reach a tag. The Windows job and the Linux job run the same suite.
12. `.gitattributes` gives every text file line feeds in every checkout. `bun run fmt:check` covers every tracked `.ts`, `.js` and `.json`, fixtures included. `tests/core/no-named-language.test.ts` reads every tracked file as text. `bun run check:paths` skips paths with a segment `tests` or `fixtures`. Nothing under `tests/` is packed, and of `scripts/` only the launchers listed in `package.json` `files`.
13. The plugin surface files: `hooks/hooks.json` (nine events, 32 entries); six directories under `skills/`, each with a `SKILL.md` whose header holds `name` and `description`; `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`; `.codex-plugin/plugin.json`, `plugins/codex/.codex-plugin/plugin.json` and `.agents/plugins/marketplace.json`; `openclaw.plugin.json`; `plugin.yaml` and `plugins/hermes/plugin.yaml`; `package.json` (`bin`); `plugins/hermes/provider.py`, whose tuple `MEMORY_TOOLS` holds twelve tool names. What pins each of them today is in `brainstorm.md` "Related work" item 4.
14. `CLAUDE.md` has these sections in order: Versioning, Codex plugin mirrors, Feature catalog, Module conventions, Hermes plugin schemas, Windows test shards, Languages, Git hooks.
15. The view writer. `initStore` claims no view writer; `runViewPass` answers `no-writer` until one is claimed. After `claimViewWriter(store, { agent })` of `src/core/view/writer.ts`, the first `runViewPass` of that device notes the claim in device-local state, answers `waiting-for-claim` and writes nothing; the next one renders and answers `rendered` with one report per page.
16. Digests that follow an id. A view pass stores the merge base of every page it renders as a blob in the `shared` partition; the blob's bytes hold the page text and the keys of its lines, and a line key of a record is `rec:<record id>`. The pass then appends a `view-render` record to `shared/log` whose body holds `sum`, the SHA-256 of the page's bytes, and `base`, the name of that blob, and holds no id. The page of a topic holds the id of the topic. So the name of a merge-base blob, and the `sum` and `base` of a `view-render` body, change with the generated ids although none of them is an id.
17. The pulse page of the view folder (`pulse.md`) is written read-only. Windows refuses to remove a read-only file, so a test that removes a tree a view pass or a repair run may have written calls `makeTreeWritable` of `tests/helpers/writable-tree.ts` first.
18. The project a record is stamped with is the caller's word to the writer: the command line derives it from its working directory (`src/core/brain/record-origin.ts`), by the git repository that directory is in, and a directory in no repository gives none. The writers under `src/core/` read no working directory for it. `tests/helpers/run-cli.ts` starts a child in the root of the repository unless it is given a `cwd`.
19. Timeouts of `tests/helpers/cli-timeout.ts`: `CLI_SPAWN_BUDGET_MS` is 60 seconds and is sized for at most two child processes of the command line; `CLI_CHILD_LIMIT_MS` is the limit of one child. One child has taken up to 25 seconds on the Windows shards. `REMOVE_SCRATCH_TIMEOUT_MS` of `tests/e2e/fixtures/update-machine.ts` is the timeout of a hook that waits for a machine's processes and removes its scratch directory.
20. `os.homedir()` is fixed when a Bun process starts, so setting `HOME` later does not move a path the product derives from it; the per-user directories are moved by `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME` and, on Windows, `LOCALAPPDATA` and `APPDATA`. `tests/helpers/env-leak-guard.ts` fails a test that leaves one of the guarded variables changed. Probed today: a plain `bun` process with `HOME` at an empty directory writes its own transpiler cache under `<HOME>/.bun/` and nothing else there.

## Goals / Non-Goals

**Goals:**

1. Every file of a store and of its view folder, as one fixed scenario writes them, is compared with a recorded state on every pull request, on Linux and on Windows.
2. A vault written by each of four released versions opens with the current code, passes the start-up repairs, answers the reads, and keeps every byte it held.
3. The unpinned parts of the plugin surface are compared with a recorded state.
4. Each recorded file is produced by one documented command, and its test shows on synthetic inputs that the comparison fails when it should.
5. No network, no tag and no installed release at test time.

**Non-Goals:**

1. Device-local state: it is keyed by machine paths and inode numbers (Context item 6).
2. The legacy `Brain/` tree and its conversion: the 1.98.0 fixtures and their tests cover them.
3. The body shapes of pulse, board, digest and dream records: the golden pins the layout of their streams with one record each; their folds have tests of their own.
4. A fixture of release 2.0.0, or of every release.
5. The Codex copies, the OpenClaw bundle, the tool schemas of the Hermes plugin and `plugins/opencode/`: pinned elsewhere or outside this record (Decision 6).
6. Any change under `src/`, `docs/`, `hooks/`, `plugins/` or `skills/`, and any change to `package.json`, `.github/workflows/ci.yml` or `CHANGELOG.md`.

## Decisions

### Decision 1. Files

| Path | Kind | Holds |
| --- | --- | --- |
| `tests/helpers/tree-archive.ts` | new | the text format of Decision 2: encode a directory, decode into a directory |
| `tests/helpers/tree-archive.test.ts` | new | the cases of Decision 2 |
| `scripts/store-golden.ts` | new | the scenario of Decision 3, the three replacements, the write form and the `--check` form |
| `tests/contract/store-golden.test.ts` | new | the cases of Decision 3 |
| `tests/contract/snapshots/store-golden.txt` | new, generated | the recorded golden |
| `scripts/released-store-fixture.ts` | new | the builder of Decision 4 |
| `tests/fixtures/released-stores/2.0.1.txt`, `2.2.0.txt`, `2.6.1.txt`, `2.6.4.txt` | new, generated | one vault per released version |
| `tests/contract/released-stores.ts` | new | the constants of the scenario, the list of versions and the shared steps of Decision 5 |
| `tests/contract/released-store-2-0-1.test.ts`, `-2-2-0.test.ts`, `-2-6-1.test.ts`, `-2-6-4.test.ts` | new | one test file per version |
| `tests/contract/released-stores-inventory.test.ts` | new | the inventory cases of Decision 5 |
| `scripts/plugin-surface.ts` | new | the record of Decision 6, the write form and the `--check` form |
| `tests/contract/plugin-surface.test.ts` | new | the cases of Decision 6 |
| `tests/contract/snapshots/plugin-surface.txt` | new, generated | the recorded plugin surface |
| `CLAUDE.md` | changed | one section (Decision 7) |

A script exports what its test calls, so that the test compares in process and never starts the script as a child. How a script and its test divide their code is not fixed here; the paths, the command lines, the formats and the cases are. Every source file stays below 700 lines.

### Decision 2. A file tree as one text file

Reasons: a store checked in as a directory fails the formatter gate on its compact JSON, can lose files to an ignore file inside it, and loses empty directories and file modes; one text file per tree has none of these faults and shows in a diff.

The format, version 1:

```
# Open Second Brain tree archive 1
# Generated by `<command>`; never edit by hand.
# <key>: <value>
== bytes=<n> sha256=<hex> lines=<k> end=<lf|none> <path>
<k content lines>
== bytes=<n> sha256=<hex> same <path>
<earlier path>
```

1. The file is UTF-8 with line feeds and ends with one line feed. The first line is fixed. Header lines start with `# `; after the first, each is `# <key>: <value>` or the generated-by line, and the encoder writes them in the order it is given.
2. One entry per file, sorted by path in code unit order. A path is relative, uses forward slashes on every platform, and is the rest of the entry line after the last field, so it may hold spaces. The fields of an entry line stand in the order shown, separated by one space each. Directories are not entries; an empty directory is not recorded.
3. `bytes` and `sha256` describe the file's bytes. The content is the file's text split at line feeds, `lines` lines of it; `end=lf` says the last byte is a line feed, `end=none` that it is not. An empty file has `bytes=0 lines=0 end=none`. A content line is never read as an entry line, because the reader takes exactly `lines` lines.
4. A file whose bytes equal those of an earlier entry is written with the bare word `same` in place of `lines` and `end`, and with no content; the one line after its entry line is the whole path of that earlier entry, which itself holds content. A path is never written between two fields, so a space in either path leaves the entry unambiguous.
5. The encoder refuses, naming the path: a file that is not valid UTF-8 or holds a carriage return or a NUL character, a symbolic link, and a path that holds a line feed.
6. The decoder writes into a directory it is given and refuses, naming the entry, and writes nothing more: a wrong first line; an entry line that is not of one of the two forms of this format (a missing, unknown, repeated or misplaced field, a count that is not a decimal number, a digest that is not 64 lowercase hexadecimal characters, an empty path); a line after the header that is neither an entry line nor one of the lines an entry line announced; a text that does not end with one line feed; a path that is absolute, holds a backslash or a segment `.` or `..`; entries out of order or twice; fewer lines than `lines`; a byte count or a digest that does not match the content; a `same` entry whose earlier path names no earlier entry or names a `same` entry, or whose `bytes` or `sha256` differ from those of the entry it names. It creates directories with mode 0700 and files with mode 0600, and a file named `FORMAT.md` with 0644; a platform without these modes ignores them.

Cases, all on trees in directories from `tempDirs()` (`tests/helpers/temp-dir.ts`):

| Case | Asserts |
| --- | --- |
| round trip | a tree with a nested directory, a directory whose name starts with a dot, an empty file, a file without a final line feed, a file whose line starts with `== `, and two files with equal bytes of which the earlier has a space in its path (`a b.txt`) beside a file `a` encodes, decodes into a second directory, and every file there has the same bytes; the second of the equal files is a `same` entry whose next line is `a b.txt` |
| order and separators | the entries are sorted by path with forward slashes, whatever order and separators the directory scan returned |
| the encoder refuses | one case each for a carriage return, an invalid UTF-8 byte, a NUL character, a symbolic link and a file name that holds a line feed; the error names the path. The last two are skipped only on a platform that refuses to create such a link or such a name |
| the decoder refuses | one case each: a changed content character (digest), a changed `bytes` value, a removed content line, two entries swapped, the same entry twice, a path `../x`, a path `./x`, a path `/x`, a path with a backslash, a `same` that names a later entry, a `same` whose `bytes` differs from the entry it names, a `same` whose `sha256` differs from the entry it names, an entry line with an unknown field, a line of text after the content of the last entry, a wrong first line; in each the error names the entry and no file of that entry is written |

### Decision 3. The golden store

**Commands.** `bun run scripts/store-golden.ts` writes `tests/contract/snapshots/store-golden.txt`. `bun run scripts/store-golden.ts --check` writes nothing, exits with 0 when the rendered text equals the recorded file and with 1 otherwise, naming the recorded file, the first line that differs with the recorded and the rendered line, and the update command; a missing recorded file is reported as missing. Any other argument exits with 2.

**The environment.** Before it loads any product module, the script creates one temporary directory and sets, all inside it: `HOME`, `USERPROFILE`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `LOCALAPPDATA`, `APPDATA`, `OPEN_SECOND_BRAIN_CONFIG` (a file path), `OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR`, and `OPEN_SECOND_BRAIN_STORE_ROOT` (the store directory of the scenario). It sets `O2B_DEVICE_ID=dev-a` and the six switches as the test preload sets them: `O2B_REPAIRS_OFF=all`, `OPEN_SECOND_BRAIN_DREAM_AUTO=false`, `OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION=false`, `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO=false`, `OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S=0`, `OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND=none`. It removes `VAULT_DIR`, `OPEN_SECOND_BRAIN_VAULT` and `OPEN_SECOND_BRAIN_VIEW_TARGET`. When it ends, also after a failure, it makes the temporary directory writable with `makeTreeWritable` (Context item 17) and removes it. The test sets and removes the same variables around the scenario and restores every one of them, also when the scenario fails.

**The scenario.** One process, the system clock fixed at `2026-11-06T10:00:00.000Z` for all of it and released at the end, device `dev-a`, agent `agent-a`, a fresh vault in a temporary directory, the store at its default place in that vault with the store id `01JBZ3NDEKTSV4RRFFQ69G5FAV`. In this order:

1. Through the functions the command line and the MCP tools call for these operations, never by building a record by hand, and with no origin passed to any of them, so that no record carries a project or a session (Context item 18) and the result does not depend on the directory the process runs in: a signal with topic `tests-first` and principle `Write the failing test first.`; a confirmed preference with topic `plain-words` and principle `Use plain words in every answer.`; a log note `The release notes were drafted.`; the pinned context `Current task: the compatibility baseline.`; the setting `topics.quiet_days` set to 30; a topic titled `Compatibility baseline`; one lane entry.
2. Through `appendRecords`: for every stream of `STORE_STREAMS` that step 1 left without a shard, one record of a kind that `src/core/store/FORMAT.md` lists for that stream, with the smallest body that kind accepts, in a partition the format allows for that stream; the `ledgers` record under the ledger name `golden`. Then one record whose body is large enough to be stored as a blob and holds no generated value.
3. The view. `claimViewWriter(store, { agent: "agent-a" })` answers `claimed: true`. Then two calls of `runViewPass` for device `dev-a`, both with the default view folder of the vault (`<vault>/o2b-memory`) as the explicit target and the configuration file of the environment: the first answers `waiting-for-claim`, the second answers `rendered` and no page of its report has the status `refused`, `busy`, `base-pending` or `deferred` (Context item 15). Any other answer fails the scenario with the report in the message.

**The recorded tree.** The archive of Decision 2 with the store under `store/` and the view folder under `view/`, generated-by line `bun run scripts/store-golden.ts`. Nothing else of the vault and nothing of the state directory is recorded.

**The three replacements**, applied in this order to paths and contents before the archive is encoded, so that `bytes` and `sha256` of the archive describe the replaced text. There is no fourth.

1. Ids. Every ULID other than the store id becomes `<id:N>`. N is the rank, from 1, of that ULID among all distinct ULIDs of the two trees sorted as text. With the clock fixed, every id of the run has the same time part and ids are strictly increasing, so the rank is the order of creation and is the same in every run.
2. Digests of content that held an id (Context item 16). For every blob under `store/<partition>/blobs/` and every file under `view/` whose written bytes held a ULID that rule 1 replaces: the SHA-256 of the written bytes is its raw digest, and the SHA-256 of its bytes after rule 1 is its replaced digest. Every occurrence of a raw digest as 64 hexadecimal characters, in a path or in content, becomes the replaced digest; a blob is thus recorded at `blobs/<first two characters of the replaced digest>/<replaced digest>`, and a `base`, a `sum` of a `view-render` body or a blob reference that named it names the replaced digest. A file whose written bytes held no replaced ULID keeps its digest and its path. The render fails, naming the file, when two files get the same replaced path, or when a blob or a view file holds a raw digest that this rule replaces: a digest of a digest is not followed.
3. Sums. In a shard line whose `body`, as written, held a ULID that rule 1 replaces or a digest that rule 2 replaces, the value of the envelope field `sum` becomes `<sum>`. Every other `sum` stays.

A value that differs between two runs and that these three rules do not make equal is a stop condition (`tasks.md`), not a reason for a fourth rule.

**Cases.**

| Case | Asserts |
| --- | --- |
| the recorded golden is current | the rendered text equals `tests/contract/snapshots/store-golden.txt`; on failure the message is the one of `--check` |
| two runs give the same text | the scenario run twice, in two temporary directories, renders two equal texts |
| every stream is recorded | for every name of `STORE_STREAMS`, the rendered tree holds a shard path `store/<partition>/<name>/`; a blob path `store/<partition>/blobs/` is present; `view/` holds at least one file |
| the view pass rendered | the scenario's two view passes answered `waiting-for-claim` and then `rendered`, as step 3 says; a scenario given a store with no claimed writer fails and names `no-writer` |
| no project is recorded | no shard line of the rendered tree holds the key `project` or the key `session` in its body |
| the sums are true before replacement | the store the scenario wrote, read through the product's reader before any replacement, yields every record and rejects none |
| no machine path is recorded | the rendered text holds neither the temporary root as the platform writes it nor that path with forward slashes |
| ids are replaced by rank | synthetic text with three ULIDs of one millisecond, given out of order and one of them twice, and the store id: the three become `<id:1>` to `<id:3>` by sorted order, both uses of one id get one token, and the store id stays |
| a sum is replaced only beside an id | two synthetic shard lines, one whose body holds a ULID and one whose body holds none: the first gets `<sum>`, the second keeps its value |
| a digest follows its content | two synthetic trees that differ only in the random part of their ULIDs, each with a blob whose bytes hold a ULID and that is stored under the SHA-256 of those bytes, a `view-render` line whose body names that blob as `base` and holds no ULID, and a second blob without a ULID that a second line names: both trees render the same text; the first blob is recorded under the SHA-256 of its replaced bytes, the `base` names that digest and the line's `sum` is `<sum>`; the second blob keeps its path and the second line keeps its `sum` |
| a digest of a digest is refused | a synthetic tree in which a second blob holds the raw digest of a blob with a ULID: the render fails and names the second blob |
| the check form reports a difference | with a recorded file in a temporary directory that differs in one character of one line: exit code 1 and the line number; with no recorded file: exit code 1 and `missing`; with an equal file: exit code 0; with an unknown argument: exit code 2 |

The test fixes and releases the clock, and saves and restores every environment variable it sets or removes, around the scenario only, and makes each temporary tree of the scenario writable with `makeTreeWritable` before the tree is removed (Context item 17).

### Decision 4. Vaults written by released versions

**The versions.** `2.0.1` (the first release with the store inside the vault), `2.2.0` (after the board and pulse streams arrived), `2.6.1` (the last tagged release before content repairs) and `2.6.4` (the latest release). `tests/contract/released-stores.ts` exports this list; the builder and the tests read it from there.

**The builder.** `bun run scripts/released-store-fixture.ts <version>` writes `tests/fixtures/released-stores/<version>.txt`. It is a development tool for Linux and macOS and is never run by a test. It needs the tag `v<version>` in the local repository and the network for the install. It refuses a version that is not on the list, and a tag whose `package.json` holds another version. Steps:

1. Extract the tag with `git archive` into an empty temporary directory. It registers no worktree and changes no file of the working tree.
2. Run `bun install --frozen-lockfile` in that directory.
3. With the working directory of every child at `<vault>`, which the builder creates in the second temporary directory before the first command, and with `HOME`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_DATA_HOME` and `XDG_CACHE_HOME` in a second temporary directory, `OPEN_SECOND_BRAIN_CONFIG` at `<that directory>/config/open-second-brain/config.yaml`, `O2B_DEVICE_ID=dev-a`, `OPEN_SECOND_BRAIN_DREAM_AUTO=false`, and `OPEN_SECOND_BRAIN_STORE_ROOT`, `VAULT_DIR`, `OPEN_SECOND_BRAIN_VAULT` and `CLAUDE_PLUGIN_ROOT` removed, run the launcher `scripts/o2b` of the extracted tree six times, each with exit code 0:

   ```
   o2b init --vault <vault> --agent-name agent-a --timezone UTC
   o2b brain init
   o2b brain feedback --topic plain-words --signal positive --principle "Use plain words in every answer." --force-confirmed
   o2b brain feedback --topic tests-first --signal positive --principle "Write the failing test first."
   o2b brain note "The release notes were drafted."
   o2b topic create "Compatibility baseline"
   ```

4. Refuse, and write nothing, when a file of the vault holds the path of either temporary directory, when the second temporary directory lies inside a git working tree, or when the body of a shard line holds the key `project` with a string that is not empty: the vault then carries the identity of the place it was built in (Context item 18).
5. Encode the vault directory with the header lines `# Generated by \`bun run scripts/released-store-fixture.ts <version>\`; never edit by hand.` and `# release: <version>`, and remove both temporary directories.

The stamps and ids in a fixture are those of the day it was built. A fixture is never rebuilt to make a test pass: a test that fails on an unchanged fixture has found a release whose data the current code no longer reads. Adding a version adds it to the list, builds its file and adds its test file.

### Decision 5. Opening a released vault with the current code

One test file per version, each calling the shared steps of `tests/contract/released-stores.ts` with its version. Several files, not one, as `CLAUDE.md` "Windows test shards" asks.

Timeouts (Context item 19). Every child runs with `limitMs: CLI_CHILD_LIMIT_MS`. Pass one and pass two each start six children and each run in a timed block of their own (a test or a hook) whose timeout is `3 * CLI_SPAWN_BUDGET_MS`; no block starts more than six children. The hook that waits for the children and removes the scratch directory has the timeout `REMOVE_SCRATCH_TIMEOUT_MS`. Every other block of these files has the timeout `CLI_SPAWN_BUDGET_MS`.

The shared steps:

1. Decode the fixture into `<scratch>/vault`. Write a configuration file that names that vault, the agent `agent-a` and the device `dev-a`. Build the environment of one machine from the test's own: per-user directories under the scratch directory, `O2B_DEVICE_ID=dev-a`, the automatic dream off, and the three settings of the sandbox (Context item 8) set back: content repairs on, the automatic store migration at its default, and no store root, so that the store is found in the vault.
2. Run the commands below with the current code, each in a child process through the suite's own helper with `cwd` at `<scratch>/vault`, which lies in no git repository, so that no command stamps the project of this repository (Context item 18), in this order. This is pass one.
3. When every child of pass one, detached ones included, has ended, take the bytes of every file of the vault.
4. Run the same commands again (pass two) and take the bytes again.
5. After every child has ended, make the scratch directory writable with `makeTreeWritable` and remove it (Context item 17): a repair run may render the read-only pulse page into the vault.

| Command | Asserts, in both passes |
| --- | --- |
| `o2b brain repair status --json` | exit code 0; `off.all` is `false` |
| `o2b brain repair run --json` | exit code 0; `ok` is `true` |
| `o2b brain doctor --json` | exit code 0; `errors` is an empty list |
| `o2b brain query --preference pref-plain-words --json` | exit code 0; `preference.principle` is `Use plain words in every answer.` and `preference.status` is `confirmed` |
| `o2b brain query --topic tests-first --json` | exit code 0; `signals` holds exactly one entry, whose `principle` is `Write the failing test first.` |
| `o2b topic list --json` | exit code 0; `topics` holds exactly one entry, whose `title` is `Compatibility baseline` |

| Case | Asserts |
| --- | --- |
| the release's content is read | the table above, pass one |
| no earlier byte is changed | after pass one, for every entry of the fixture: a file whose name ends in `.jsonl` exists and starts with the fixture's bytes; every other file has exactly the fixture's bytes, apart from a `FORMAT.md`, which has the fixture's bytes or those of `src/core/store/FORMAT.md` |
| a second pass changes nothing | the table above, pass two; the set of files and every byte equal those taken after pass one |

The statuses the repair rules report for each version are recorded in the summary and are not asserted: a rule may converge while it lists work that is still owed.

The comparison of "no earlier byte is changed" is one function of `tests/contract/released-stores.ts` that takes the entries of a fixture and a directory and returns the paths that break the rule. The assertion of each row of the command table is likewise one function of that file that takes the exit code and the output of the command and returns what breaks the row, so that the inventory cases can show it fail without a process.

The inventory cases, in `tests/contract/released-stores-inventory.test.ts`, start no process:

| Case | Asserts |
| --- | --- |
| the fixtures are the listed versions | the files of `tests/fixtures/released-stores/` are exactly `<version>.txt` for every version of the list |
| each fixture is a whole store of its release | it decodes without a refusal; its header holds `release: <version>`; it holds `.open-second-brain-store/shared/store.json` and `.open-second-brain-store/private/store.json`, and at least one shard under each of `shared/events`, `shared/log` and `private/topics` |
| a fixture holds no machine path and no project | no content line holds `/home/`, `/Users/` or `/tmp/`; no shard line has a body with the key `project` and a string that is not empty |
| the command assertions can fail | on synthetic outputs, one case per row of the command table: an exit code 1 with an otherwise right output is returned as a breach for each of the six rows; `off.all` `true` is returned for the status row, which is the case of repairs left off; `ok` `false` for the run row; a `errors` list with one entry for the doctor row; another principle and the status `candidate` for the preference row; no signal and two signals for the signal row; no topic and another title for the topic row; the right output with exit code 0 is returned as no breach for each row |
| the byte comparison can fail | on synthetic trees in directories from `tempDirs()`: a shard with one changed character in an earlier line is returned; a shard that is shorter than the fixture's is returned; a shard with lines added after the fixture's bytes is not; a changed `store.json` is returned; a missing file is returned; a `FORMAT.md` with other bytes than the fixture's and the shipped page's is returned |

### Decision 6. The plugin surface record

**Commands.** `bun run scripts/plugin-surface.ts` writes `tests/contract/snapshots/plugin-surface.txt`; `--check` and any other argument behave as in Decision 3.

**The recorded text.** A first line `# Plugin surface of Open Second Brain.`, a second line `# Generated by \`bun run scripts/plugin-surface.ts\`; never edit by hand.`, then one section per source in the order below, each a line `## <source>` followed by its rendering and an empty line. Line feeds only, one final line feed.

| Source | Rendering |
| --- | --- |
| `hooks/hooks.json` | JSON |
| `skills/<name>/SKILL.md`, one section per directory of `skills/`, sorted | the header block: the lines between the first two `---` lines, as they are |
| `.claude-plugin/plugin.json` | JSON without `version` |
| `.claude-plugin/marketplace.json` | JSON |
| `.codex-plugin/plugin.json` | JSON without `version` |
| `plugins/codex/.codex-plugin/plugin.json` | JSON without `version` |
| `.agents/plugins/marketplace.json` | JSON |
| `openclaw.plugin.json` | JSON without `version` |
| `plugin.yaml` | the file's lines without the line that starts with `version:` |
| `plugins/hermes/plugin.yaml` | the file's lines without the line that starts with `version:` |
| `package.json` | JSON of the value of `bin` only |
| `plugins/hermes/provider.py` | the names of the tuple `MEMORY_TOOLS`, one per line, in the order of the file |

"JSON" is the parsed value written with two spaces of indentation, the keys of every object sorted in code unit order and every list in the order of the file. "Without `version`" removes that one key at the top level and nothing else. A section is identical on every platform: the sources are read as text with line feeds, which every checkout has.

The script fails, naming the source, when a source file is missing, a JSON file does not parse, a `SKILL.md` has no header block, a `version` line or key that should be removed is absent, or no `MEMORY_TOOLS` tuple with at least one name is found. An entry of `skills/` that is not a directory, and a directory of `skills/` without a `SKILL.md`, fail as well.

What is left out and why: the Codex copies of the hooks and the skills, the vendored tool schemas, the OpenClaw bundle and the Python entry points are each pinned against their source or by a test of their own; `plugins/opencode/` is source code and declares nothing a file can be read from; the version values are pinned by `scripts/sync-version.ts --check`. Some of what is recorded is also pinned by a narrower test (the MCP servers of the Claude Code manifest, the tool names of the OpenClaw manifest); the overlap is kept, because recording a whole file is simpler than listing its unpinned keys.

**Cases.** The renderer takes the root it reads from, so every case but the first runs on a small tree written to a directory from `tempDirs()` that holds the twelve kinds of source with short contents.

| Case | Asserts |
| --- | --- |
| the recorded surface is current | the text rendered from the repository equals `tests/contract/snapshots/plugin-surface.txt`; on failure the message is the one of `--check` |
| a skill description is recorded | changing the `description` line of a skill in the synthetic tree changes the rendered text in that skill's section and nowhere else |
| a new skill is recorded | adding a directory with a `SKILL.md` adds a section |
| a hook definition is recorded | changing one matcher, one status message and one command of the synthetic `hooks.json`, each in a case of its own, changes the rendered text |
| key order is not surface | reordering the keys of a synthetic manifest leaves the rendered text equal; reordering a list changes it |
| a version is not recorded | changing the `version` of each synthetic manifest and of both `plugin.yaml` files leaves the rendered text equal |
| the two `plugin.yaml` files are recorded apart | changing the `hooks` list of one of them changes one section only |
| the curated tool list is recorded in order | swapping two names of the synthetic `MEMORY_TOOLS` changes the rendered text |
| a broken source is an error | one case each: a source file removed, a JSON file that does not parse, a `SKILL.md` without a header block, a plain file under `skills/`, a directory under `skills/` without a `SKILL.md`, a JSON manifest without `version`, a `plugin.yaml` without a `version:` line, a `provider.py` without the tuple, a `provider.py` whose `MEMORY_TOOLS` tuple is empty; the error names the source |
| the check form reports a difference | as the last row of Decision 3, for this script |

### Decision 7. The section in `CLAUDE.md`

One section, `## Stored data baseline`, inserted immediately before `## Git hooks`. It says, in at most fifteen lines: which three kinds of recorded file exist and where; the update command of each (`bun run scripts/store-golden.ts`, `bun run scripts/plugin-surface.ts`, `bun run scripts/released-store-fixture.ts <version>`); that a change which alters what the product writes, a recorded manifest field, a hook definition or a skill header runs the matching command and commits the changed file; that a released fixture is never rebuilt to make a test pass; and that the tests under `tests/contract/` are the gate, with no CI step and no hook of their own.

Reconciliation with a parallel pull request that also edits `CLAUDE.md`: this section stands alone at its place. If the base branch gained other sections meanwhile, rebase and keep every section; if another section was inserted at the same place, both stay, this one last before `## Git hooks`.

### Decision 8. Cost, timing files, changelog and version

1. Today's sizes, re-measured and recorded in the summary with `wc -c tests/contract/snapshots/*.txt tests/fixtures/released-stores/*.txt`: a released fixture is expected near 110 kilobytes, since the three copies of the format page are stored once (Context item 9 and Decision 2 item 4).
2. Run time is recorded in the summary from `bun test tests/contract tests/helpers/tree-archive.test.ts`. Each released-store test file starts twelve child processes, six per timed block (Decision 5); the other new test files start none.
3. Windows: after CI, for every new test file the Windows shards report above 5000 milliseconds, the run is folded into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>`, as `CLAUDE.md` "Windows test shards" says, and the changed timing file is part of the pull request. The four released-store files are the likely ones. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
4. `.github/linux-test-timings.json` is not edited: a file it does not list weighs the median, and it is folded only when the shards of a run drift apart.
5. No version bump and no release heading. No line under `## [Unreleased]` of `CHANGELOG.md`: that section lists what a user of the product can observe.
6. No entry in `docs/catalog/`: no command, tool, hook, skill or setting is added. `tests/contract/snapshots/` may already hold files of other snapshots; this change adds two files there with names of its own and touches no other.

## Risks / Trade-offs

1. The golden is one text for every platform. If the Windows shards render another text, the product writes platform-dependent bytes into a store or a view; that is recorded as a finding with the differing lines, and no replacement rule is added for it (`tasks.md` rule 6).
2. The rank rule rests on every id of the scenario coming from the one generator under one fixed millisecond. An id from another source would make two runs differ; the case "two runs give the same text" finds it. The digest rule follows one step, from content that held an id to its digest; a digest derived from such a digest is refused by the render and is a stop condition.
3. A released fixture holds what a short command sequence writes, not a long-lived brain. It proves that the shapes those releases wrote are still read, and it is the only data in the repository that a 2.x release produced.
4. The repair statuses of a released vault are not asserted, so a rule that stops converging is seen only through `ok`, the doctor and the reads.
5. A manifest file that is added later is not noticed until it is added to the table of Decision 6.
6. The builder depends on the network and on tags and is not exercised by CI. Its output is: the inventory cases and the four tests fail on a fixture that is not what the builder is specified to write.
7. `setSystemTime` in a plain process is behaviour of the runtime observed today (Context item 4). If the pinned Bun of CI does not have it, the write form of the golden script cannot fix the clock; that is a stop condition, checked in the preconditions.
