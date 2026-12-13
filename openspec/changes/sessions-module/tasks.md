# Tasks for the sessions module

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-catalogue.md`, then this change folder: `proposal.md`, `design.md` and `specs/sessions-module/spec.md`. Work in order, one section at a time. Before each section, read the design decision and the spec requirements it names. Tick each box as soon as its work is done, so that an interrupted run resumes at the first open box. Partial edits from an earlier attempt may already be in the tree: review them, keep what is right and finish the rest. Change nothing this list does not ask for. If the brief and the code disagree, stop at that task and report the exact difference.

## Environment and rules

1. Work only in this checkout, on branch `refactor/sessions-module`. The base is `origin/main`, and it contains the archived change `registration-per-domain`.
2. Set `T="$(mktemp -d)"` once. Keep saved evidence and temporary copies under it, never in the checkout. Remove it at the end.
3. Never read or write real user state: configuration, vaults or state directories. Tests get temporary directories from `tempDirs()` in `tests/helpers/temp-dir.ts`. Never stop a process you did not start. Do not commit, push or open a pull request.
4. English only. No exclamation marks. Write the product name as "Open Second Brain" in full. Keep every new source or test file below 700 lines.
5. Only these paths may change:
   - New files: `src/core/brain/sessions/module.json`, `src/core/brain/sessions/index.ts`, `docs/modules/core/brain/sessions.md`, `tests/contract/sessions-door.test.ts`, `tests/contract/sessions-promises.test.ts`, `tests/cli/import-session-door.test.ts`, `boundaries/baseline/core/runtime.jsonl`.
   - Edited files: `src/core/brain/sessions/checkpoint.ts`, `discover.ts` and `import.ts` (the time calls only); `src/cli/brain/verbs/import-session.ts` and `src/core/brain/handoff.ts` (import statements only); `boundaries/baseline/core/brain/sessions.jsonl`, `core/board.jsonl`, `core/brain.jsonl`, `mcp.jsonl` and `cli.jsonl`; `boundaries/recorded.txt`; `docs/module-catalogue.json` and `docs/module-catalogue.md`; `package-files.txt`.
   - `openclaw/index.js`, only when its rebuilt output differs.
   - The ticks in this file.
6. Never edit a tracked source, snapshot, fixture, baseline or exclusion to produce a failure. Known violations are made in a temporary copy of the tree. Make the copy with `mkdir "$T/copy" && git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$T/copy" && ln -s "$PWD/node_modules" "$T/copy/node_modules"`, and remove it after each control.
7. During a section, run only the tests it names. The whole gate runs once, in section 7.

## 0. Preconditions

- [ ] 0.1 Run `bun install --frozen-lockfile`. Confirm that `src/core/brain/sessions/` holds exactly the 16 files the design lists, and no `index.ts` or `module.json`. Confirm that `src/core/paths/index.ts` exports `isoSecondAt` and `isoDateAt`. Inspect `git status --short --untracked-files=all` and preserve unrelated work.
- [ ] 0.2 On the unchanged tree, run the three commands of design Decision 7 and save their output under `$T/base/`. The dependency list must print 35 `exception` lines, including `exception core/brain/time.ts`. The inner-edge count must print `source 12 35` and `importers 52 89`. If either differs, stop and report.
- [ ] 0.3 Save `bun run boundaries:report -- --json` and `bun run boundaries:cycles -- --json` under `$T/base/`. Run `bun run boundaries:check -- --base origin/main` and confirm it prints `boundaries: ok`.
- [ ] 0.4 As a baseline, run `bun test tests/core/brain.sessions.import.test.ts tests/core/brain/sessions tests/cli/import-session-roles.test.ts tests/cli/session-discovery.test.ts tests/core/brain/handoff.test.ts tests/core/architecture/import-cycles.test.ts`. Record the pass counts.

## 1. Tests first (design Decision 6; spec: door, promises)

- [ ] 1.1 Write `tests/contract/sessions-door.test.ts`, modelled on `tests/contract/kernel-doors.test.ts`.
  - The value names and the type names of `src/core/brain/sessions/index.ts` equal the Decision 3 table: 25 values and 8 types, nothing more.
  - Each type is exported by a whole `export type` statement.
  - A synthetic consumer that requests `lineReaderRetainedBytes` from the door fails to type-check, while a neighbour consumer passes.
  - Run the test and see it fail, because the door does not exist yet.
- [ ] 1.2 Write `tests/contract/sessions-promises.test.ts`, with one `describe` per promise, numbered 1 to 5 as on the contract page. It imports the module only through the door and passes the vault, `host` and `now` explicitly.
  - **1. Detection by content.** For each log in `tests/fixtures/sessions/` (`claude-minimal.jsonl`, `codex-minimal.jsonl`, `grok-minimal.jsonl`, `hermes-minimal.jsonl`, `opencode-minimal.jsonl`), `detectAdapterFromHead(readSessionDetectHead(path))` chooses that format. `sessionAdapterFormatChoices()` equals `auto` followed by the registered ids. A head of unrelated JSON gives no adapter. `getAdapter` with an unknown id throws and names every registered id. Importing an unrecognised log throws `SessionImportError` and leaves the vault unchanged.
  - **2. The detection head.** A directory and a missing path give an empty head. A final line without a newline is in the head.
  - **3. Idempotent import and dry run.** Use a log that yields at least one signal, built as in `tests/core/brain.sessions.import.test.ts`, and a vault set up as that test does. The second applied run reports `signals_created` 0 and as many deduplicated signals as the first run created. A dry run into a fresh vault leaves every file byte-identical: compare paths and SHA-256 before and after.
  - **4. Discovery.** Set the `host` home to a temporary directory that holds a log under a runtime root. The log is in `discoveryGap(discoverSessions(vault, { host }))` until `recordSessionImports(vault, [record], now, host)` runs. After that it stays out of the gap when its modification time changes, and it is back in the gap when its bytes change. `discoverSessions` leaves the bytes of `readSessionLedger(vault)`'s file and of the vault unchanged.
  - **5. Two vaults.** Alternate imports and records between two temporary vaults with the same logs, in the order A, B, A. Each vault's signal count, ledger entries and gap reflect only its own operations.
  - Run the test and see every group fail, because the door does not exist yet.
- [ ] 1.3 Write `tests/cli/import-session-door.test.ts`.
  - Use `runCli` from `tests/helpers/run-cli.ts`, in process. `brain import-session <log> --vault <vault> --dry-run --json` reports the same counters as `importSessionPath(vault, log, { agent, dryRun: true, now })` called through the door on a second fresh vault with the same log.
  - The first vault is byte-identical before and after.
  - Before the door exists, the test fails on its door import. It is a characterization of the command: it must pass once the door exists while the handler still uses inner imports (task 2.4), and again after the handler moves to the door (task 3.4).

## 2. Declaration and door (design Decisions 1 to 3; spec: declared host module, door, explicit instant)

- [ ] 2.1 In `src/core/brain/sessions/checkpoint.ts`, `discover.ts` and `import.ts`, replace the import of `../time.ts` with an import of `isoSecondAt` and `isoDateAt` from `../../paths/index.ts`. Rewrite each call `isoSecond(d)` as `isoSecondAt({ nowMs: d.getTime() })`, and each `isoDate(d)` as `isoDateAt({ nowMs: d.getTime() })`, keeping the same `Date`. No other line changes. Run `bun test tests/core/brain.sessions.import.test.ts tests/core/brain/sessions tests/core/brain/sessions-import-offline.test.ts tests/core/state/surfaces.test.ts`, and compare with the counts from 0.4.
- [ ] 2.2 Create `src/core/brain/sessions/index.ts`.
  - It contains only `export { ... } from "./<file>.ts";` and `export type { ... } from "./<file>.ts";` statements, grouped by the files of the Decision 3 table.
  - `isSessionAdapterId` is forwarded from `./types.ts`.
  - The file has no other statement and no default export.
- [ ] 2.3 Create `src/core/brain/sessions/module.json`.
  - It holds `layer` `"host"`, `tier` 1, `allow` `["core/paths"]`, and `exceptions` sorted by `imports`.
  - There is one entry for each `exception` line that the dependency command of Decision 7 now prints: 34 in all. Each `imports` path is relative to `src/`. Each `until` is the text the Decision 2 table gives for the file's planned owner, with `<owner>` replaced by the module name.
  - Rerun that command. It must print `allow core/paths` and exactly the 34 entries.
- [ ] 2.4 Run `bun test tests/contract/sessions-door.test.ts tests/contract/sessions-promises.test.ts tests/cli/import-session-door.test.ts`. All three pass. If a promise fails on the unchanged behaviour, stop and report it. Do not change product code to make it pass.

## 3. Consumers (design Decisions 4 and 5; spec: door or recorded edge, no more code loaded)

- [ ] 3.1 In `src/cli/brain/verbs/import-session.ts`, replace the six imports of `../../../core/brain/sessions/*.ts` with one value import and one whole `import type` statement from `../../../core/brain/sessions/index.ts`. Keep the same names.
- [ ] 3.2 In `src/core/brain/handoff.ts`, change the type import of `SessionTurn` to `./sessions/index.ts`.
- [ ] 3.3 Leave every other importer named in the Decision 4 table, and every test, unchanged.
  - Rerun the load-point listing and `diff` it against `$T/base/`. The outputs are identical.
  - Rerun the inner-edge count. It prints `source 10 28` and `importers 52 89`.
- [ ] 3.4 Run `bun test tests/cli/import-session-door.test.ts tests/cli/import-session-roles.test.ts tests/cli/session-discovery.test.ts tests/core/brain/handoff.test.ts tests/core/brain/handoff-rederive-authority.test.ts tests/core/architecture/import-cycles.test.ts`. All pass.

## 4. Contract page (design Decision 6; spec: promises)

- [ ] 4.1 Write `docs/modules/core/brain/sessions.md` in the shape of `docs/modules/core/fs.md`, in at most 80 lines.
  - It names the door and the test file.
  - Its State section follows Decision 6.
  - It states the five promises in the order and wording of the spec requirements, from "A log's format is decided by its content" to "Vaults do not affect each other".
  - It does not repeat the dependencies.
- [ ] 4.2 Check that each numbered promise has the matching `describe` in `tests/contract/sessions-promises.test.ts`.

## 5. Records (design Decision 7)

- [ ] 5.1 Run `bun run boundaries:update -- --base origin/main`, then `bun run boundaries:check -- --base origin/main`, which prints `boundaries: ok`. A second update leaves identical bytes. Compare the baseline with `origin/main` by `(rule, file, target)`:
  - D1 entries are added for exactly the 117 edges that the inner-edge count reports, in the six partitions Decision 7 names.
  - The three R4 entries of `boundaries/baseline/core/brain/sessions.jsonl` are gone.
  - `boundaries/recorded.txt` gains `module core/brain/sessions`.
  - Nothing else grows, and `boundaries/cycle-cuts.jsonl` is unchanged.
- [ ] 5.2 Compare `bun run boundaries:report -- --json` with the base:
  - `units.declared` and `declarations.total` are both 5.
  - `modules` shows 5 declared, 34 exceptions and 6 shims.
  - `fileCycles` and `unitCycles` are identical.

  Compare `bun run boundaries:cycles -- --json`: no new proposal, and the `listed` and `unlisted` counts do not rise.
- [ ] 5.3 Update the catalogue.
  - In both `docs/module-catalogue.json` and `docs/module-catalogue.md`, the `core/brain/sessions` row takes `allow: ["core/paths"]`.
  - In `docs/module-catalogue.md`, the status names five directories with a `module.json`, and hypothesis 17 adds that the unit `core/brain/sessions` is declared alone with 34 exceptions, and that the other feeding units and groups join when they are claimed.
  - Set `O2B_CATALOGUE_AID=openspec/changes/archive/2026-12-13-module-catalogue/measure.py`. Both `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md` print `RESULT pass`.
- [ ] 5.4 Run `bun run scripts/pack-manifest.ts --write`. Check that `package-files.txt` gains only `src/core/brain/sessions/index.ts` and `src/core/brain/sessions/module.json`, then run `bun run pack:check`.
- [ ] 5.5 Run `bunx bun@1.4.4 run build:openclaw`. If `openclaw/index.js` changed, build again in a temporary directory and confirm the bytes are identical. Otherwise leave the file unchanged.

## 6. Acceptance (design "Acceptance")

- [ ] 6.1 In a copy (rule 6), restore the original inner import in `src/core/brain/handoff.ts`, then run `bun run boundaries:check`. It exits 1 with a D1 finding for that edge.
- [ ] 6.2 In a fresh copy, delete the `core/brain/progress.ts` entry from `exceptions`. `bun run boundaries:check` exits 1 with an M2 finding.
- [ ] 6.3 In a fresh copy, add `"core/fs"` to `allow`. `bun run boundaries:check` exits 1 with an M2 finding.
- [ ] 6.4 In a fresh copy, point the session imports of `src/core/board/provenance.ts` at the door, then run the load-point listing. Its output differs from `$T/base/` on at least one hook line.
- [ ] 6.5 In a fresh copy, add `export { lineReaderRetainedBytes } from "./read-lines.ts";` to the door. `bun test tests/contract/sessions-door.test.ts` fails.
- [ ] 6.6 On temporary copies of both catalogue files, set the `core/brain/sessions` row's `allow` to `[]`. The aid's `check` fails.
- [ ] 6.7 Run `bun test tests/contract --timeout 60000`, `bun run scripts/cli-surface.ts --check`, `bun run scripts/mcp-surface.ts --check`, `bun run scripts/plugin-surface.ts --check` and `bun run scripts/store-golden.ts --check`. Every command exits 0, and no snapshot or fixture changes.
- [ ] 6.8 Run `bun test tests/scripts/boundaries-*.test.ts tests/scripts/relocation-*.test.ts`. All pass.

## 7. Gate

- [ ] 7.1 `bun run test`
- [ ] 7.2 `bunx tsc --noEmit -p .`
- [ ] 7.3 `bun run lint`
- [ ] 7.4 `bun run fmt:check`
- [ ] 7.5 `bun run check:paths`
- [ ] 7.6 `bun run sync-plugin-mirrors:check`
- [ ] 7.7 `bun run scripts/sync-version.ts --check`
- [ ] 7.8 `bun run catalog:check`, `bun run link-ratchet:check` and `bun run check:hermes-scan`
- [ ] 7.9 `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v`. Confirm that `test_static_schemas_match_live_tools_list` ran and passed.
- [ ] 7.10 `openspec validate sessions-module --strict`. Compare `git diff --name-only origin/main` and the untracked files with the allowlist in rule 5.

## 8. Report

- [ ] 8.1 Report:
  - Every box, ticked or with the reason it is not.
  - Each deviation from `design.md`, with its reason.
  - The final outputs of the three Decision 7 commands, and the baseline difference by rule and partition.
  - The pass counts of the gate, and the number of changed files.
  - Anything in this brief that did not match the code.

## Workflow follow-up

- After the full quality cycle is green, run `openspec archive sessions-module --yes`. Check that `openspec/specs/sessions-module/spec.md` exists, and run `openspec validate sessions-module --type spec --strict`.
- After CI, check the Windows shard times of the three new test files. If one exceeds 5000 milliseconds, run `.github/scripts/windows-timings.sh <run-id>` and include `.github/windows-test-timings.json`. If the Linux `validate-tests` shard summaries drift apart, run `.github/scripts/linux-timings.sh <run-id>` and include `.github/linux-test-timings.json`.
- No version bump, release heading or changelog line is due.
