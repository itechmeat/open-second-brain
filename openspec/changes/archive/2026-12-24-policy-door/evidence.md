# Evidence of the change `policy-door`

Every record below was taken by the command it names. The base is the tree the work started from; its lists, load listing and graph are saved under `$T/base` and `$T/list-*`.

## 0.1 Preconditions and the base

| Precondition | Where it lies on the base |
| --- | --- |
| `relocation-rules` | open under `openspec/changes/relocation-rules` |
| `decouple-storage-and-diagnostics` | archived as `2026-12-18-decouple-storage-and-diagnostics` |
| `store-door` | archived as `2026-12-18-store-door` |
| `cut-remaining-cycles` | archived as `2026-12-17-cut-remaining-cycles` |
| `kernel-door-sweep` | archived as `2026-12-18-kernel-door-sweep` |
| `preparatory-cuts` | archived as `2026-12-19-preparatory-cuts` |
| `combined-relocation` | archived as `2026-12-20-combined-relocation` |

One precondition is an open change on this tree, `relocation-rules`; the other six are archived. The work of the preconditions is present in the tree: the row lies at its final paths, no shim of the row exists, and the gate passes.

- `bun run boundaries:check -- --base origin/main` prints `boundaries: ok`, exit 0.
- `bun run boundaries:catalogue` prints `RESULT pass` twice, exit 0.
- Storage refuses a content write on a frozen vault with no policy file imported: `tests/core/store/storage-operations.test.ts` imports `src/core/store/freeze-gate.ts` alone, 8 pass, 0 fail.

## 0.2 Lists derived on the base

| List | Count | Saved as |
| --- | --- | --- |
| files of the module | 76, no `planned` line | `$T/list-files.txt` |
| `allow` lines | 4: `core/fs`, `core/integrity`, `core/paths`, `core/text` | `$T/list-deps.txt` |
| `exception` lines | 39 | `$T/list-deps.txt` |
| targets a declaration cannot carry | 1 `shim` line: `src/core/brain/time.ts`; no `inner`, `host` or `later` line | `$T/list-targets.txt` |
| entries carried | 3: C2 `protect.ts`, R4 `freeze.ts` and `trust.ts` to the shim | `$T/list-carried.txt` |
| importers outside the module | 674: 337 `development`, 334 `eligible`, 3 `reachable`, none `planned` or `forbidden` | `$T/list-incoming.txt` |
| names `eligible` importers take | 284 lines | `$T/list-door.txt` |
| handler files of the entry units | 76 lines | `$T/list-handlers.txt` |
| hooks, plugins and scripts | 16 lines | `$T/list-hooks-scripts.txt` |
| tests | 332 lines | `$T/list-tests.txt` |
| exceptions of other declarations | 1: sessions for `core/brain/policy/safeguard.ts` | `$T/list-other-declarations.txt` |
| references that are not imports | 482 lines | `$T/list-non-import-refs.txt` |
| inventory rows naming the owner | 21: 14 `unit-declared:core/brain/policy`, 7 `symbols-gone` | `$T/list-inventory-rows.txt` |
| callers of the operations that gain an input | 129 lines | `$T/list-required-input-callers.txt` |
| users of the caches, hooks and counter | 95 lines | `$T/list-cache-users.txt` |
| importers whose only edge targets the safeguard file | 40 of class `eligible` | this page, section 5.1 |

## 0.3 Differences between the derived lists and the design

Each difference names the two readings where there are two, the one taken, and the correction the specification needs.

1. **The base.** The design and the tasks name `origin/main`, which is the merged base on this tree: the row lies at its final paths there and the combined move is on that branch. Every `--base origin/main` and `boundaries:update` uses that base.
2. **The marker state is not in the module.** The design takes "the marker stamps and paths, the marker reload counter" and "both reset hooks" out of the policy module. On this tree they lie in `src/core/store/freeze-gate.ts`, the storage gate the change `decouple-storage-and-diagnostics` made the owner of the freeze check; `src/core/brain/freeze-marker.ts` re-exports them, and both files are planned for `core/store-engine`. Reading taken: the marker cache, `freezeMarkerReloadCount` and `resetFreezeMarkerCache` stay in storage, because the freeze enforcement is storage's by the second precondition and a policy change may not move it. The policy module takes out the state that lies in its own files: the settings fingerprint cache (`settings-source.ts`), the binding cache (`write-binding/index.ts`) and the warning set with its reset hook `resetPermissionWarnings` (`permissions/document.ts`). The run memo has two slots, the settings fold and the write binding. Correction: in the design section "Context and state" and in task 2.2, replace "the marker stamps and paths, the marker reload counter" by nothing, replace "both reset hooks" by "the warning reset hook", and drop `readFreezeMarker` and `assertVaultNotFrozen` from the list of readers that take the memo. In the table of lists, the row "Users of the module-level caches" measures storage state.
3. **`deviceIdOrEmpty` does not exist.** The design says the freeze calls the provider "where `deviceIdOrEmpty` runs today" and passes "the configuration path `brainVerbContext` returns". On this tree the freeze verb inlines the call: `resolveDeviceId(config)` inside `try` and `catch`, with `config` the configuration path `brainVerbContext(flags)` returns. Reading taken: the verb supplies the fail-open provider over that path. Correction: in the design section "Context and state", replace "`deviceIdOrEmpty`" by "the `resolveDeviceId` call of the freeze verb".
4. **The door names.** The design's table holds nine values and seventeen types. The `door` lines of the base hold 284 names, because most `eligible` importers are mixed consumers that keep their recorded edges until their own module is declared. The derived independent consumers are 46 whole files: 38 safeguard-only files outside hooks plus 8 type-only files, after excluding the two files whose type query sits beside a legacy `require`. They take twelve of the inventory's names and three types the inventory lacks: `PermissionSubject` (`src/core/audit/receipts/types.ts`), `DoctorIssueNaming` (`src/core/brain/temporal/render/finding-refs.ts`) and `EmbeddingSunsetDeclaration` (`src/core/search/embeddings/sunset.ts`). A later check added guard-name imports to three safeguard hooks and four mixed files, 49 whole files in all and four partial statements. Reading taken: the door is widened with these three types as stated contract additions, each with its consumer and a line in the door test, as the design's own sentence allows ("widened only with the consumer that needs a name and a matching contract test"). The inventory is then nine values and twenty types. Correction: add three rows to the design's table and write "twenty types" in task 1.1.
5. **A shim target on the base.** The base prints one `shim` line, `src/core/brain/time.ts`, and carries two R4 entries to it. The design expects none and names the cut: `isoSecondAt` and `compactRunStampAt` from the paths door with the existing instant. The cut is made here before the declaration (task 2.2).
6. **The catalogue row.** The row of `core/brain/policy` lists `core/store-engine` under `allow`, and the `allow` lines of the base do not print it, because no file of the module imports the engine's door. Both catalogue forms are corrected when the module is declared (task 7.1).

## 0.4 Characterization on the base

| Command | Result |
| --- | --- |
| `bun test tests/core/architecture tests/contract tests/core/brain/vault-guard-census.test.ts` | 1995 pass, 1 skip, 31 fail, 2027 tests in 100 files. 30 of the failures are the known set of the move (24 in `dependency-direction.test.ts`, 3 in `destructive-site-census.test.ts`, 3 in `vault-guard-census.test.ts`). The 31st, `packaged resources resolve from the unpacked copy`, fails only because `npm` is not on the PATH of the shell that ran it; with `npm` on the PATH it passes (1 pass). |
| `bun run scripts/cli-surface.ts --check` | exit 0 |
| `bun run scripts/mcp-surface.ts --check` | exit 0 |
| `bun run scripts/plugin-surface.ts --check` | exit 0 |
| `bun run scripts/store-golden.ts --check` | exit 0 |

## 0.5 Suites named by the design, on the base

| Command | Result |
| --- | --- |
| `bun test tests/core/brain/permissions tests/core/brain/policy-settings-source.test.ts tests/core/brain/policy-settings-write.test.ts tests/core/brain/freeze-marker.test.ts tests/core/write-binding.test.ts tests/core/vault-scope.test.ts` | 233 pass, 0 fail, 11 files |
| `bun test tests/cli/brain-permissions.test.ts tests/cli/brain-settings-cli.test.ts tests/cli/brain-freeze.test.ts tests/mcp/brain-settings-tool.test.ts` | 42 pass, 0 fail, 4 files |

Every file the two commands name exists at that path on this tree; nothing was located by basename.

## 0.6 Read counts on the base

`bun test tests/core/brain/policy-read-counts.test.ts` with `O2B_PRINT_READS` set. The clock of each counted run stands 3 seconds ahead, past the racy window of `fs-stamp.ts`, so a stamp vouches for its bytes at once: the regime of a process that starts long after the last change, and the same count however long a run takes. Two runs printed the same 27 lines.

| Run | Unswitched machine (`_brain.yaml`, settings shards, freeze marker) | Store-only machine |
| --- | --- | --- |
| `brain permissions show --json` | 0, 0, 0 | 0, 2, 0 |
| `brain permissions ledger --json` | 0, 0, 0 | 0, 1, 0 |
| `brain settings get` | 1, 0, 0 | 0, 1, 0 |
| `brain settings list` | 1, 0, 0 | 0, 2, 0 |
| `brain settings set` | 3, 0, 0 | 0, 3, 0 |
| `brain settings unset` | 3, 0, 0 | 0, 4, 0 |
| `brain freeze --json` | 0, 0, 0 | 0, 1, 0 |
| `brain unfreeze --json` | 0, 0, 1 | 0, 0, 1 |
| `brain doctor --json` | 12, 0, 0 | 1, 25, 0 |
| `search query --json` | 4, 0, 0 | 0, 4, 0 |
| one write batch of ten note creations | 21, 0, 0 | 0, 12, 0 |
| one tool server, ten reads and ten writes | 31, 0, 0 | 0, 52, 0 |
| one dream pass (`dream run`) | 0, 97, 0 | 0, 67, 0 |
| the session start hook (a child process) | 0, 32, 0 | not measured |

Differences from the design's list: the tool server is driven in process through `mcpHarness` over the server class a child process runs, with one module state for the whole sequence, which is what one process means for a cache; the dream pass runs on the fixture of the dream trigger, whose `vault` layout is unswitched and whose `env` layout is store-only; the hook runs in a child process with a counting preload.

## 0.7 Loads of the base

The load listing of the base (280 load points) is saved in `$T/base/loads.json`, the import graph with the validated shims in `$T/base/graph.json`. The policy imports of every consumer the lists select are the 674 `incoming` lines of `$T/list-incoming.txt`, with their kinds: 620 value, 44 type, 8 of both kinds, 2 dynamic.


## 0.8 The base and the head after the work

- The start failing set, recorded once before the work: `bun test tests/core/architecture tests/contract tests/core/brain/vault-guard-census.test.ts` -> 2009 pass, 1 skip, 30 fail, 2040 tests in 101 files. The 30 are the known move set: 24 in `dependency-direction.test.ts`, 3 in `destructive-site-census.test.ts`, 3 in `vault-guard-census.test.ts`.
- Clean export of HEAD for the capture proof: `git archive HEAD` into `$T/base-clean`, with the new policy entry, read-count and counter helper files copied in. Results: characterization `tests/core/brain/permissions tests/core/brain/policy-settings-source.test.ts tests/core/brain/policy-settings-write.test.ts tests/core/brain/freeze-marker.test.ts tests/core/write-binding.test.ts tests/core/vault-scope.test.ts` 233 pass, 0 fail, 11 files; routes `tests/cli/brain-permissions.test.ts tests/cli/brain-settings-cli.test.ts tests/cli/brain-freeze.test.ts tests/mcp/brain-settings-tool.test.ts` 42 pass, 0 fail, 4 files; `tests/contract/policy-entries.test.ts` 13 pass, 0 fail; `tests/core/brain/policy-read-counts.test.ts` 27 pass, 0 fail; the four surface checks exit 0; `tests/contract` 675 pass, 1 skip, 0 fail.
- The 46 whole-file consumers and the 7 guard-name rewrites are in section 5.1. The derived list, exclusive of `hooks/lib/process-ceiling.ts`, `hooks/session-capture.ts` and `hooks/pulse-session-end.ts`, contains 46 files; the hook rule of open question 2 was overridden for those three and for four mixed guard statements so `bun scripts/relocate.ts doors --dry-run --json` exits 0 on the declared module (see section 7).

## 1 Contract and route tests

- `tests/contract/policy-door.test.ts`: 9 values, 20 whole-statement types, origins from `index.ts`, seven promise groups, close, exact group members, private-name compile refusal.
- `tests/contract/policy-promises.test.ts`: 18 tests covering the seven promises. Promise 7 includes the owned-memo separation test and the borrowed-store test.
- `tests/contract/policy-loads.test.ts`: static door closure holds only `index.ts`, `open.ts`, `safeguard.ts`, `protect-targets.ts` plus the `core/fs`, `core/paths` and `core/text` kernel closures; no static value import in `open.ts`; every dynamic group import literal; opening and loading groups resolves nothing; no group closure reaches a door importer.
- `tests/core/runtime/permission-warnings.test.ts`: one emission for one store through loader, parser and both predicates; one emission for each of two stores with the same defect, also when two store-only scopes read the shared setting under one label; one writer per scope.
- `tests/contract/policy-entries.test.ts`: 17 tests through `runCli` and `mcpHarness` pass on the head. The comparison on the clean HEAD export ran the 13 cases the file held before task 4.3 added its cases.
- `tests/core/brain/policy-read-counts.test.ts`: 29 tests pass on the head and on a worktree of the base. Each run asserts that its command and its preparation succeed, and a run must be seen reading a file wherever the base read it. The settings set run first named `notes.limit`, which the command refuses on the base and on the head, so its counts were those of a refused command; it now sets `dream.candidate_threshold`, which reads `_brain.yaml` 3 times unswitched and the shards 5 times store-only on the base and on the head.

## 3.2 Read counts after the change

The settings fold moved from a module cache to handle or run memo. The runs that still call direct entry points repeatedly grew as measured here (`O2B_PRINT_READS` output and the test table). Every key not listed stays at or below its base count. The growth is accepted with its number and recorded in `tests/core/brain/policy-read-counts.test.ts` as `ACCEPTED_GROWTH`:

| Run (fixture) | Base `settingsShards` | Head `settingsShards` | Accepted growth |
| --- | --- | --- | --- |
| brain doctor (store-only) | 25 | 36 | 11 |
| one search (store-only) | 4 | 6 | 2 |
| one dream pass (unswitched) | 97 | 104 | 7 |
| one dream pass (store-only) | 67 | 74 | 7 |
| the session start hook (unswitched) | 32 | 37 | 5 |

Reason: a direct entry point kept for unmigrated callers keeps no state between calls and re-reads the settings fold. Each growth is real extra reads of the settings shards, one per repeated `loadBrainConfig` of the run that the module cache served before: the doctor checks, the search configuration and the note roots, the digest pages and owner scope of the dream pass, and the injection limits and standing rules of the hook. Each is settled by the second way of the design, the measured growth; the first way, a memo at the entry point, would edit the callers of those modules, which the design leaves to their own changes.

The write batch reads as on the base: 21, 0, 0 unswitched and 0, 12, 0 store-only. Its memo reaches the privacy judgement, the target reservation and the create commit, and `resolveNoteTarget` passes it to the vault scope reader as well as to the binding check; without the memo at the vault scope reader the store-only batch read the shards 32 times. The tool server's counts stay at its base counts.

The test holds every run to its base count plus the growth listed, a ceiling. The session start hook read the shards 30 times on the base and 35 times on the head in a later measurement on the same machine, five more as above; the base count of 32 recorded first is kept, and the hook stays below its ceiling of 37.

## 4.1 Declaration measurement and level

`bun run boundaries:measure -- --module core/brain/policy` on the result:
- 80 `file` lines (76 moved plus `index.ts`, `open.ts`, `protect-targets.ts`, `read-memo.ts`), 0 `planned`;
- `allow` `core/fs`, `core/integrity`, `core/paths`, `core/text`;
- 38 `exception` lines, no `inner`, `shim`, `host` or `later` line;
- `level declared`; `unmet 2 38` (exceptions for undeclared owners) and `unmet 3 270` (recorded inner edges of shipped importers and tests); conditions 1, 4 and 5 hold.
- The `carried` lines on the result are empty: the C2 entry of `protect.ts` was cleared when `homedir` left `protect.ts` and the two R4 entries of `freeze.ts` and `trust.ts` to `src/core/brain/time.ts` were cleared when both take the paths door with `isoSecondAt` and `compactRunStampAt`, preserving instant precision. `bun run boundaries:update -- --base origin/main` was run twice, never by hand; the second run updated 0 files.

## 5.1 Consumer disposition

Moved as whole files (49): the 38 safeguard-only non-hook files, the 8 type-only files, and the 3 safeguard hooks `hooks/lib/process-ceiling.ts`, `hooks/session-capture.ts`, `hooks/pulse-session-end.ts`. Four mixed files kept their other inner policy imports and moved only their safeguard import to the door: `src/cli/brain/verbs/clusters.ts`, `src/mcp/brain/brief-view-tools.ts`, `src/mcp/brain/review-tools.ts`, `src/mcp/tool-error-codes.ts`. `src/core/brain/sessions/discover.ts` and `mining-census.ts` use the door; its `module.json` allows `core/brain/policy` and its safeguard exception is removed; both catalogue forms follow. `src/core/decision-model/config.ts` and `diagnostics.ts` keep their recorded edge because their type query sits beside a legacy `require`. Hooks and scripts other than the three above keep their recorded edges under open question 2.
Route handlers moved to demand points: `src/cli/brain/verbs/{freeze,permissions,protect,settings,set-primary}.ts`, `src/cli/vault/verbs/{status,inspect}.ts` and `src/mcp/brain/settings-tools.ts`, each a literal `await import` of the door inside its async handler, closing in `finally`.

## 5.2 Accepted loads and comparison

`openspec/changes/policy-door/accepted-loads.json` lists 96 existing load points with 199 files; each file is the warning writer `src/core/runtime/permission-warnings.ts` at a point reaching a portable caller of the warning loaders, or `src/core/brain/policy/open.ts` and `protect-targets.ts` at a point reaching the door statically. The accepted reason for both sets is rule D6: a new file of a non-kernel module at a point that existed before the change, named with the exact point and files. New load points and the route counts are in the `route` lines of the comparison (`src/core/brain/policy/index.ts` 56 files, 12 per-package routes).

Comparison on the result: `bun run boundaries:measure -- --compare "$T/base" --module core/brain/policy --accept openspec/changes/policy-door/accepted-loads.json --declared 1` -> `figure declared 6 7`, `figure proposals 40 40`, `figure unlisted 2 2`, `load points 293 added 13 removed 0 findings 0`, exit 0.

## 6.1 Disabled-behaviour runs of the seven promises

Each run was made in a disposable copy of the tracked and untracked files (`$T/copy`, `node_modules` linked) and the file restored afterwards; the restored tests pass in the final checks.

| Promise | Test | Disabled behaviour | Command | Failing assertion | Restored |
| --- | --- | --- | --- | --- | --- |
| 1 | `policy-promises.test.ts` "a human shared document takes precedence over the legacy file" | reverse human authority in `storedPermissionsText` | `bun test tests/contract/policy-promises.test.ts -t "a human shared document takes precedence over the legacy file" --timeout 60000` | `expect(loaded.document?.default_action).toBe("deny")`, received `undefined` / legacy allow path | pass, 18 pass |
| 2 | "tied deny entries resolve by document order..." | reverse deny and allow in `VERDICT_TIGHTNESS` | `bun test tests/contract/policy-promises.test.ts -t "tied deny entries resolve by document order" --timeout 60000` | `toEqual` expected `deny`/`entry:deny-one`, received ask/allow order | pass |
| 3 | "an invalid timestamp reports a failed append..." | make append failure return `logged: true` | `bun test tests/contract/policy-promises.test.ts -t "an invalid timestamp reports a failed append" --timeout 60000` | `expect(failed.logged).toBe(false)`, received `true` | pass |
| 4 | "legacy edits, no-op writes, device refusals and operator-only refusal keep bytes" | remove operator-only refusal | `bun test tests/contract/policy-promises.test.ts -t "legacy edits, no-op writes, device refusals and operator-only refusal keep bytes" --timeout 60000` | `Expected "operator_only_setting"`, received `undefined` | pass |
| 5 | "a repeated freeze keeps the first marker and two lifts record one removal" | remove the existing-marker early return in `freezeVault` | `bun test tests/contract/policy-promises.test.ts -t "a repeated freeze keeps the first marker" --timeout 60000` | `toEqual` expected `changed: false`, first `by`/`reason`; received rewritten marker | pass |
| 6 | "the exact deadline passes, expiry follows, and abort wins over expiry" | check deadline before the abort signal in `checkpoint` | `bun test tests/contract/policy-promises.test.ts -t "the exact deadline passes, expiry follows, and abort wins over expiry" --timeout 60000` | `toBeInstanceOf(SafeguardAbortError)` received the timeout error | pass |
| 7 | "each handle owns its memo and closing one leaves the other warm" | share one module-level memo between handles | `bun test tests/contract/policy-promises.test.ts -t "each handle owns its memo and closing one leaves the other warm" --timeout 60000` | `expect(after.counts.settingsShards).toBe(0)`, received `1` | pass |

## 6.2 Disabled-behaviour runs of the guards

| Guard | Disabled behaviour | Command | Failing assertion | Restored |
| --- | --- | --- | --- | --- |
| Export inventory | add `export { capOutput }` to `index.ts` | `bun test tests/contract/policy-door.test.ts --timeout 60000` | `it exports exactly its values and whole-statement types`: `Expected 0 / Received 1` difference | pass |
| Static door closure | static value import of `protect.ts` in `open.ts` | `bun test tests/contract/policy-loads.test.ts --timeout 60000` | `the static door closure holds only the four policy leaves and declared kernel doors`: `Expected 0 / Received 2` difference | pass |
| Run memo in the write batch | drop `memo` at the `createNote` commit site, then at the target reservation site | `bun test tests/core/brain/policy-read-counts.test.ts --timeout 120000` | both write batch runs fail: `_brain.yaml` 21 to 31 unswitched, shards 12 to 32 store-only | pass, 27 pass |
| Required warning sink | omit the sink at `parsePermissionsDocumentText` in `document-source.ts` | `bunx tsc --noEmit -p .` | `src/core/brain/policy/permissions/document-source.ts(95,17): error TS2554: Expected 3 arguments, but got 2.` | pass |
| Device provider on a repeated freeze | call `opts.deviceProvider()` before the existing-marker check | `bun test tests/contract/policy-promises.test.ts -t "a repeated freeze keeps the first marker" --timeout 60000` | `expect(providerCalls).toBe(1)`, received `2` | pass |
| Direct reader freshness | add a module-level cache in `readBrainSettingsFromStore` | `bun test tests/core/brain/policy-settings-source.test.ts -t "a record written between two reads is seen by the second" --timeout 60000` | `the direct reader is fresh on every call` failed: second read saw 7 after a record set 8 | pass |

## 7 Records, acceptance and comparison

- `bun run boundaries:update -- --base origin/main` ran after all source and consumer edits; `bun run boundaries:check -- --base origin/main` -> `boundaries: ok`.
- `bun run boundaries:catalogue` -> `RESULT pass` twice. Both catalogue forms state the policy `allow` without `core/store-engine` and the sessions `allow` with `core/brain/policy` and no policy `intended` entry.
- `bun run scripts/pack-manifest.ts --write` wrote 2449 packed paths; `package-files.txt` gained the five new policy files, `module.json` and `src/core/runtime/permission-warnings.ts`.
- `bun run catalog:build` wrote `docs/catalog/INDEX.md`; `bun run catalog:check` -> `feature catalog check: ok`. `bun run sync-plugin-mirrors` wrote 11 mirrored files; `sync-plugin-mirrors:check` passes.
- OpenClaw bundle rebuilt with the pinned `bunx bun@1.4.4 run build:openclaw`; bytes unchanged (`git diff --stat openclaw/index.js` empty).
- `docs/modules/forwarding-paths.md` live row for `src/core/brain/time.ts` updated from 150 importers and 141 withheld to 148 importers and 139 withheld after `freeze.ts` and `trust.ts` take the paths door; the register test passes.
- Acceptance rows executed: comparison row (findings 0), module listing row (`level declared`, unmet 2 and 3 only), architecture cycle tests (`module-cycles.test.ts`, `import-cycles.test.ts` 30 pass), policy-loads, read-counts, policy-entries seeded faults by the disabled runs above, warning writer test, surface checks and store golden, catalogue row. The other rows of the acceptance table (the rename and shim, boundary gate violations, catalogue row edits, surface field removal) ran afterwards in disposable copies, recorded in section 7.3; `pack:check` was run in the final checks, and the archive task is left to the delivery step.

## 2.3 The warning sink on every route

The parser, the loaders and both conflict predicates take the sink as a required parameter. The note creation, preference and write disposition files cannot import the host writer, so their readers take an optional sink carried in the options their callers already pass, and each composition file of a route that reaches them passes `permissionWarningSinkFor` of its vault and configuration: the signal writer (inline scan, session capture and its hook, session import, fact routing, checkpoint, extract and dead letter recovery), the note create and write batch, the scaffold stub and repair lane, the ingest, inbox drain and source removal, the document retirement of the hygiene apply, the receipt compaction and schema apply consults of both surfaces, the dream pass with its staged and dry-run forms (summary, status, explorer, health and review), the knowledge pack and bundle restore, and the library facade. The library facade passes it because an edge from `src/core/brain/sdk.ts` to the runtime unit closes no cycle (`module-cycles.test.ts` and the gate pass). The writer resolves its store scope only when a first warning arrives, so a route that meets none reads nothing for it. Paths that reach no permissions read are left as they were: a preference write that names no owner, the derived facts, the merge and the memory import.

`tests/contract/policy-warning-routes.test.ts` drives each route family over a fresh vault whose document allows every write and carries one unknown field, and holds the warning lines to exactly `warning: <document>: future_key: unknown field ignored (forward-compat)` once. The same file run on a `git archive HEAD` copy, with the writer file copied in for its one import: 8 pass, 0 fail, the base printing the same line once per route. Each route fails when its sink is removed:

| Route family | Sink removed | Failing case |
| --- | --- | --- |
| note create | `brain_create_note` handler | the disposition of a note create |
| write batch update | the deny consult of an append | the deny consult of a write batch update |
| note owner gate | the projection owner gate of a create | the owner gate of a write batch create |
| receipt compaction | the consult of `brain_receipts`, then of `brain receipts` | the receipt compaction case, each surface |
| schema apply | the consult of `schema_apply_mutations`, then of `brain schema apply` | the schema apply case, each surface |
| ingest | the disposition of the ingest | the ingest and removal case |
| source removal | the consult of the removal | the ingest and removal case |
| document retirement | the consult of the retirement | the document retirement case |
| preference owner gate | the sink of the named owner gate | the preference write that names its owner |

## Further cases of tasks 1.3, 1.4, 1.5 and 4.3

| Test | Behaviour disabled in a disposable copy | Failing case |
| --- | --- | --- |
| `policy-promise-cases.test.ts` | a seeded value set again by hand counts as no change | the seeded value case of promise 4 |
| `policy-promise-cases.test.ts` | the settings write keeps no record of the store it was decided from | the destination case of promise 4 |
| `policy-promise-cases.test.ts` | the freeze calls its provider before the identity check | the identity case of promise 5 |
| `policy-promise-cases.test.ts` | the settings fingerprint drops the quarantine stamp | the quarantine case of promise 7 |
| `policy-entries.test.ts` | the settings tool resolves the writer before the board check | the board check case |
| `policy-entries.test.ts` | `brain set-primary` writes with agent authority | the set-primary case |
| `policy-entries.test.ts` | `vault inspect` reports every binding as admitting | the status and inspect case |
| `policy-entries.test.ts` | a handler imports a type from an inner policy file | the handler import case |
| `policy-read-counts.test.ts` | the privacy judgement drops the batch memo | both update batch runs |

The new entry cases pass on the base copy, apart from the handler import case, which states the result of the change. The update batch reads 21, 0, 0 unswitched and 0, 12, 0 store-only on the base and on the head.

## 7.3 Acceptance table

Each row ran in a disposable copy of the tracked and untracked files, the rename row in a detached worktree of the head with the tree staged, and the comparison against the base saved from `origin/main`. Every copy was removed after its control.

| Row | Success | Known violation | Result |
| --- | --- | --- | --- |
| Renames and copies | no `R` or `C` line; 11 forwarding files before and after | move `trust.ts` with nothing left; move it and leave a forwarding file | `R098` line; `C098` line and 12 forwarding files |
| Boundary gate | `boundaries: ok`; a second `boundaries:update -- --base origin/main` writes 0 files | D1, M2, M1, D4 and C2 faults | each exits 1 naming the file |
| Module listing | `level declared`, `unmet 2 38`, `unmet 3 270`, no `inner`, `shim`, `host` or `later` line | type import of a later-row file in `trust.ts` | a `later` line |
| Load comparison | `findings 0`, `figure declared 6 7`, proposals 40 40, unlisted 2 2 | static door import in `freeze.ts`; one file dropped from the accept file; one surplus file | exit 1 with an `added`, an `added` and a `surplus` line |
| Cycle and direction tests | the known direction failures only | type-only import from `trust.ts` to `dream-apply.ts` | `module-cycles.test.ts` reports the closing edge and the new proposal |
| Door, promise and entry tests | pass | `export { capOutput }` in the door | the gate passes, the inventory test fails |
| Catalogue | `RESULT pass` twice | drop `core/text` from the JSON row; change only the documented tier | `PROBLEM allow differs`; `RESULT fail` |
| Surfaces and golden bytes | the four checks exit 0 | remove `unset` from the `brain_settings` actions | `mcp-surface` exit 1 |
| Package and feature catalog | both clean | leave the door out of `package-files.txt` | `unlisted packed path` |
| Load test | 4 pass | static settings writer import in `open.ts` | 3 fail |
| Read counts | 29 pass | drop the memo at the commit, the reservation or the privacy judgement site | the batch runs fail; at the privacy judgement site the update batch reads `_brain.yaml` 31 times instead of 21 unswitched and the shards 32 times instead of 12 store-only |
| Entry faults | pass | human authority for the tool; target checked after the vault; writer resolved before the board check; provider before the marker check; reversed tightness | three entry tests fail; the target test fails; the board test whose configuration path names a directory fails; the freeze promise test fails; the decision promise test fails |
| Warning writer | 4 pass | one writer for every scope | the label test and the scope test fail |

Every known violation of the table is caught.

## 7 Corrections the specification needs after the move

1. **Base and commands.** On the main branch after the move `origin/main` is the right base, so the design and task commands stand. `$T/base` was saved with `--base origin/main`. Of the preconditions, `relocation-rules` is open on this tree, and `preparatory-cuts` and `combined-relocation` are archived.
2. **Marker state stays in storage.** Verified and applied to the design and the tasks. The marker stamps, marker path cache, `freezeMarkerReloadCount` and `resetFreezeMarkerCache` live in `src/core/store/freeze-gate.ts`, which is planned for the already declared `core/store-engine`; the policy face `src/core/brain/freeze-marker.ts` only re-exports them. The policy memo has two slots (settings fold and write binding), and `readFreezeMarker` / `assertVaultNotFrozen` take no memo. Task 2.2 and the design "Context and state" should remove marker stamps, marker paths, the reload counter and both marker reset hooks from the policy list; task 1.6's marker run-memo case does not apply because the marker has no policy memo.
3. **`deviceIdOrEmpty` does not exist.** Verified and applied to the design and the tasks. The freeze verb inlines `try { resolveDeviceId(config) } catch { return "" }` with the configuration path `brainVerbContext` returns; the design sentence should name that call.
4. **Door inventory.** Verified and applied to the design and the tasks. The design table is nine values and seventeen types; add the three types `PermissionSubject`, `DoctorIssueNaming` and `EmbeddingSunsetDeclaration` from section 0.3 item 4, making twenty types. Task 1.1 should say twenty types.
5. **The temporary warning edges of three finished owners.** Verified: an import of the host writer from `src/core/rules/preference.ts` makes `module-cycles.test.ts` report a closing edge and a new proposal. Applied to the design and task 2.3: the three files take an optional sink from their caller, and every composition file of a route that reaches them passes the host writer (section 2.3 below). Design "Context and state" and task 2.3 name temporary host edges from `src/core/brain/notes/create-note.ts`, `src/core/rules/preference.ts` and `src/core/rules/write-disposition.ts` to `src/core/runtime/permission-warnings.ts`. Adding those three value edges creates three new module proposals (`notes/preference/write-disposition -> core/runtime`) that `tests/core/architecture/module-cycles.test.ts` rejects as closing edges of finished owners and that `--compare` reports as `grown proposals` / `new proposal`. On this tree they cannot be taken with the acceptance condition of no new proposal. Reading taken: pass the warning sink as an optional argument from the caller and use a no-op sink where the caller has none (`noteOwnerGateVerdict`/`gateNoteOwnerFrontmatter`/`CreateNoteInput.warn`, `ResolveWriteDispositionOptions.warn`, and the `warn` option of the preference owner gate); `writeSignal` carries it to the disposition and the CLI and MCP feedback callers pass `permissionWarningSinkFor`, which keeps the `brain feedback` warning fixture byte-identical while the doctor, migration and feedback-tool direct calls keep the host writer. Correction: delete those three temporary edges from the design and task 2.3 (or state that they wait until those modules are declared), and add a sentence that the required-sink guard is proven by omitting one caller in the type check, not by keeping a finished-owner edge.
6. **The forwarding-paths doors dry-run and hook dispositions.** Verified with a narrower cause: with the four guard statements of the mixed files pointed back at `safeguard.ts`, the forwarding-paths test and the doors preview still pass, but `bun run boundaries:check -- --base origin/main` reports `new D1 ... no entry` for each, because the gate records no D1 entry for an import of a name the door exports. Applied to the design and task 5.1 in that form. With policy declared, `bun scripts/relocate.ts doors --dry-run --json` retargets every remaining outside import of a name the door exports; if any remains, it adds `open.ts` and `protect-targets.ts` to existing load points and refuses with `verification new load`. Task 5.1 excludes hooks under open question 2 and mixed consumers, but `tests/core/architecture/forwarding-paths.test.ts` requires the doors preview to exit 0. Reading taken: moved the three safeguard hook imports (`hooks/lib/process-ceiling.ts`, `hooks/session-capture.ts`, `hooks/pulse-session-end.ts`) and the guard statements of the four mixed files (`clusters.ts`, `brief-view-tools.ts`, `review-tools.ts`, `tool-error-codes.ts`) to the door, with their points in `accepted-loads.json`; `doors --dry-run --json` exits 0 with 0 refusals. Correction: add those files to task 5.1 (hooks take the door statically, not under open question 2) or state that the doors preview is exempt from deferred guard edges; the register row of `src/core/brain/time.ts` changes from 150 importers / 141 withheld to 148 / 139.
7. **The read-count settlement is needed in the result.** Applied in part: the write batch growth was a missing memo at the vault scope reader and is gone; the other five stay as measured growth (section 3.2). Removing the settings-source module cache raises five listed counts (section 3.2). The design allows accepting measured growth with its number; the numbers belong in the acceptance evidence and the pull request description. If no growth is wanted, each of those entry points would need a handle or run memo threaded through its synchronous call chain, which the design's "No other caller is edited to carry state" excludes.
8. **Inventory rows.** Not applied: the first result of the design section "Inventory rows" already states it. All 21 rows naming `core/brain/policy` in `docs/module-store-remainder.md` resolve to the storage owner: owner `core/store-engine`, whole-file rows `file-gone`, mixed rows `symbols-gone` unchanged; the table is re-sorted. The design's three results should state that keeping the responsibility in storage is the result taken when no file moved into the module.
9. **The device-provider entry test cannot be written base-first.** Verified and applied to the design and the tasks. The base freeze route resolves `resolveDeviceId` before calling `freezeVault` even on a repeated freeze, so a CLI test that catches an early provider call also fails on the clean base. Reading taken: the provider-call guard is tested in `policy-promises.test.ts` with a counting provider, which passes on the head and fails when the provider is called before the existing-marker check; the entry test keeps its base-passing config-bytes cases. Correction: task 1.8 and the acceptance row should name the policy promise test (or a provider seam) for that seeded fault instead of `policy-entries.test.ts`.


## Further checks after the full run

- `tests/core/install/ownership.test.ts` failed because the protection verb now supplies `home` to the policy context: the field was removed from `src/core/brain/policy/protect.ts`, so the `codex_instruction_fence` row's source moved to `src/cli/brain/verbs/protect.ts` in `src/core/install/ownership.ts`; 38 tests pass.
- `tests/mcp/lane-private-partition-reach-census.test.ts` gained the four `src/core/brain/policy/protect.ts` host-file writes reachable through the door's type re-exports from `src/mcp/`, classified `not-reachable` with the header count 248; 8 tests pass.
- `tests/core/brain/protect.test.ts` `printSnippet` for the codex target now passes the explicit home; 43 tests pass.
- Two full-suite failures outside the policy work (`tests/core/bench/failure-modes.test.ts` metric 4 and `tests/core/brain/doctor-exit-census.test.ts` code census) also fail on the clean HEAD export and are recorded as pre-existing move-state failures, not caused by this change.
