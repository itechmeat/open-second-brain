# Proposal

## Why

The board's dream step and session discovery find a Claude Code session log only under roots the machine declares. Today that is the `projects` folder of `CLAUDE_CONFIG_DIR` when the process's own environment names one, `~/.claude/projects`, and the `claude_session_roots` setting (`src/core/runtime/host-facts.ts:765-813`). The dream worker, the discovery sweep and the explicit import run with one environment, so a profile the operator runs Claude Code under on the same machine (`~/.claude-one`, `~/.claude-two`) is invisible to every one of them: on the machine that reported this, 54 of 69 multi-turn sessions of a week had their log outside the declared roots. The hook that created each session's lifecycle row was handed the transcript path and dropped it (`src/core/brain/session-lifecycle.ts:121`, `:703`; the row it writes carries the session id alone, `:897-908`). Four minor review comments of the 2.1.2 change (pull request 391) are still open on `main`, and three tests of the suite fail on a later calendar date.

## What Changes

1. Every Claude Code profile folder beside the home's `.claude` is a root. `resolveSessionRootsFor` adds, after `~/.claude/projects`, the `projects` folder of every sibling `~/.claude-*/` that holds a `projects` directory, in name order, deduplicated by real path with the other roots. A folder that fails that test is not a root and is not reported. One directory listing of the home, no recursion, no file read.
2. A relative `CLAUDE_CONFIG_DIR` gives an absolute root. The directory is resolved against the process's working folder before `projects` is appended, so discovery's absolute-path contract holds.
3. A log imported through another spelling of a root is recorded under the spelling the sweep reads. `runtimeForPath` judges containment on the real paths of both sides, and the ledger key of an imported log inside a root is that root's spelling, so an import through a symlinked `CLAUDE_CONFIG_DIR` no longer stays outstanding.
4. The detection head keeps a line of exactly `SESSION_DETECT_HEAD_BYTES` ended by CRLF. The head reader asks for two bytes past the bound instead of one.
5. The session lifecycle keeps the transcript path its hook was handed, in a device-local file of the per-store device state (`<device state>/board/session-paths.json`, schema 1), never a store record: no migration, nothing synced. The board's dream enumeration offers the logs it names that no root covers, and the file leaves with the private partition (the lost-partition purge and the leave).
6. `docs/board.md` says that an invalid `claude_session_roots` is named by the discovery sweep alone: the dream reads fail open and report nothing.
7. Three date-bound tests: two are made independent of the day they run (the two-machines update journey redates its fixture copy; the merge-pointers test pins the lint's `now`); the third, the launcher bootstrap, is not date-bound (the npm registry's certificate expires under the shifted clock) and is left as it is. A weekly CI job that runs the suite with the clock moved forward is the standing guard; it is deferred to a follow-up pull request (design D8).

## Capabilities

### New Capabilities

- `session-log-roots`: which Claude Code roots a machine has and how they are found; absolute roots; the ledger key of an imported log; the detection head's byte bound with CRLF.

### Modified Capabilities

- `board-dream`: the enumeration of "The dream finds candidates in this store's sessions" also offers the logs the session lifecycle was handed the path of; a new requirement states the device-local index, its bounds and what a moved log means.
- `board-html-page`: the purge that removes the page of a lost private partition also removes the session path index.
- `held-partitions`: leaving `private` clears the session path index.

## Impact

1. Session discovery, the board's dream reads, the discipline transcript scanner and the pulse rename read one more root family. Their cost is one `readdirSync` of the home folder and one `statSync` per `.claude-*` entry (measured here: 0.04 ms and 0.003 ms on a home of 123 entries with three such names). No hook path gains a walk or a file read larger than the index (under 300 KB at its cap, typically a few KB).
2. Device-local state: one new file beside the board's scan ledger, written atomically with mode 0600, never synced, removed with the private partition. No store record changes; no migration.
3. Documentation: `docs/dream.md`, `docs/board.md`, `src/core/store/FORMAT.md` (one sentence under "Device-local state"), `docs/catalog/search.json`, `docs/catalog/planning.json`, `CHANGELOG.md`.
4. Tests: new `tests/core/board/session-paths.test.ts`; additions to `tests/core/runtime/host-facts.test.ts`, `tests/core/brain/sessions/discover.test.ts`, `tests/core/brain/sessions/detect-head.test.ts`, `tests/core/board/session-logs.test.ts`, `tests/core/store/partition-leave-board.test.ts`, `tests/core/store/partition-leave-board-recovery.test.ts`, `tests/core/brain/session-lifecycle*.test.ts`, `tests/e2e/update-two-machines-by-vault-copy.test.ts` (through `tests/e2e/fixtures/update-machine.ts`), `tests/core/brain/store-only-lifecycle-writers.test.ts`; the weekly workflow job is deferred (design D8).
5. Release: version 2.5.2 in `package.json`, propagated by `bun run scripts/sync-version.ts`; `CHANGELOG.md` under `## [2.5.2]` with its link reference. Fixes only.
