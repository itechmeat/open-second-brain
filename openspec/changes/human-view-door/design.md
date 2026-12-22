# Design

## Context

`src/core/view/` renders the store into pages, reads the owner's edits back, keeps replaced versions, and decides which device may write. The catalogue gives it layer `domain` and tier 1.

M is a measurement, P a projection from the import graph. Loads were traced in a fresh process per route on the branch of the search module. Task 0.2 repeats every figure on the merged base.

| Fact | Figure |
| --- | --- |
| Files, lines | 40, 9803; above 700 lines are `render.ts` 799 and `corrections.ts` 776 (M) |
| Inner files of declared modules it imports | 6, all of rules: `rule-subject.ts`, `rule-classify.ts`, `rule-subject-summary.ts`, and under `gates/` `view-names.ts`, `view-paths.ts`, `view-guard.ts` (M) |
| Host files it imports | 2: `src/core/config.ts`, `src/core/runtime/collect-garbage.ts` (M) |
| `exception` lines | 62: 29 store and storage files, 12 pulse, 10 topics, 4 board, the 2 host files, and one each of the dream, store migration, atomic writes, quoting and delivery shaping (M) |
| Later modules, shims | 0, 0 (M) |
| Declared modules it depends on (`allow` lines) | 6: fs, integrity, paths, rules, store-engine, text (M) |
| Carried baseline entries | 8, all of D1 and all into rules (M) |
| Names and edges from outside | 36 names; 308 edges, 278 of them from tests (M) |
| `require`, dynamic import, child process, changing module state | none (M) |
| Process state | the platform, read in `default-folder.ts` and `pulse-page.ts` (M) |
| Catch blocks | 71 (M) |
| Cycles | the unit lies in the one large cycle of planned modules; no line of `boundaries/cycle-cuts.jsonl` names it (M) |

```sh
bun run boundaries:measure -- --module core/view > "$T/view.txt"
grep -E '^(inner|host|later|shim|carried|exception|allow)' "$T/view.txt"   # out of the unit
grep '^incoming' "$T/view.txt" | grep -v ' tests/'                         # into the unit
grep '^door' "$T/view.txt"                                                 # names used outside
grep -rnE 'require\(|import\(|process\.|homedir\(' src/core/view
grep -rnw catch src/core/view
bun run boundaries:cycles
```

**What no longer holds in the agreed version of this change.**

| Agreed earlier | Now | Why |
| --- | --- | --- |
| Ten earlier changes are preconditions, the doors of topics, the task board and the pulse board among them | `search-door` and one correction | the relocations and kernel doors are merged; a declaration may carry an exception for a unit that is not declared yet |
| A static door that names every value outside code imports | `openView` with groups | a static door loads the whole unit at every caller of one name; the light door is the accepted pattern |
| One `ViewContext` object for every function | ports, each a `Pick` of what a run uses | most functions take the opened store and their options already (M); only the automatic pass, the pulse page and the dream step resolve anything |
| The board page step is created here, with a second refresh for a page created during a pass | the step exists (`BoardPageStep`, loaded by `PULSE_VIEW_OPERATIONS.boardPage.load`) and nothing is added | merged earlier. A page created during a pass is refreshed by the next publication, which is the behaviour of today |
| The scanner of the census must learn dynamic imports | done | merged earlier |
| A characterization test and an in-process test of the commands are written here | `tests/contract/view-characterization.test.ts` and `tests/cli/view-door.test.ts` exist | merged earlier |
| The folder calculation of the path redaction is an open question | closed: it is a fact of the `core/paths` door with its process form in `src/core/config.ts`, so `src/mcp/brain/device-path.ts` needs no view file | the calculation was lowered earlier |
| The audit folder goes to the hook file that resolves the vault | the new hook file `device-audit-dir.ts` in `hooks/lib/` | `store-migration-door` plans that file; one place serves both |
| Accepted loads are listed in advance | none is accepted | no route may load more than its base, and Decision 6 shows room at each |

The agreed intent stays: a domain module of tier 1 in place, values that arrive from the caller, a value the base resolves after a step that can stop still resolved at that point, no source file moved, and every guard shown to fail when it is removed.

**Preconditions.** `search-door`, which brings `MissingOperationError` and `requireOperationFacts`, and the correction of Decision 2.

## Decision 1. One pull request, after one correction

| Work | Acceptance | A violation that must fail |
| --- | --- | --- |
| Missing safety tests | every row of Decision 2 has a passing test | the guard of the row removed |
| Names, ports, refusals | no `inner` and no `host` line of `core/view` | one member left out at one entry |
| Door and declaration | the gate accepts the module; the door closure is two files | a value exported by the door |
| Importers and loads | the limits of Decision 6 | the renderer imported again in `hooks/pulse-reply.ts` |

A second pull request would only merge a module with half of its ports. The correction is separate because it changes what is stored and refused, while this change must be able to state that no result changes.

**No neighbour is waited for.** Imports of topics, the task board, the pulse board, the dream and store migration are `exception` lines, which a declaration may carry. Whichever change declares second turns the entry into an import of the door.

| Step of `docs/module-graduation.md` | Decided in |
| --- | --- |
| 1 measure | Context, task 0.2 |
| 2 level | Decision 8 |
| 3 dependencies | Decisions 3, 4 and 8 |
| 4 context, host inputs, state | Decisions 4 and 5 |
| 5 door and own imports | Decisions 3 and 7 |
| 6 declaration | Decision 8 |
| 7 handlers and importers | Decision 7 |
| 8 contract page and tests | Decisions 8 and 9 |
| 9 tier 2 evidence | not needed, tier 1 |
| 10 records and loads | Decisions 6 and 8 |

## Decision 2. Data safety

**Held today.** The guard was removed in a disposable copy and a test of the named file failed (M), except in the rows marked "by reading". Paths are under `tests/core/view/` unless they begin with `tests/`.

| Property | Held by |
| --- | --- |
| Only the device that holds the writer role writes pages, and a fresh claim settles before the first render | `view-writer.test.ts` |
| A private edit goes to the private partition, or is refused and left on disk where that partition is missing | `view-render.test.ts`, `board-restore.test.ts` |
| Private rules, private held notes and private cards reach no page | `view-pages.test.ts`, `topic-page-content.test.ts`, `board-privacy.test.ts` |
| A foreign file at a board path is not taken over, and a note of the person's own at the path of the pulse page is not overwritten | `board-restore.test.ts`, `pulse-page.test.ts` |
| A decision whose newer version cannot be read lends no title to the pages | `tests/core/topics/decision-title-incomplete.test.ts` |
| A pass stops between pages when its budget ends | `auto-render.test.ts`, `dream-view-budget.test.ts` |
| A session start renders at most once an hour | `auto-render.test.ts`, `tests/hooks/view-render.test.ts` |
| A large deletion is applied only by the owner's acceptance of that version | `accept.test.ts` |
| Below local reach a topic page is marked as text written by agents | `tests/mcp/brain-topic.test.ts` |
| A repeated pass writes nothing (by reading) | `view-render.test.ts` |
| What the owner wrote is captured before it is replaced (by reading) | `page-io.test.ts`, `corrections.test.ts`, `view-kept-versions.test.ts`, `view-edit-provenance.test.ts`, `retire.test.ts` |
| A record in quarantine reaches no page (by reading) | `decisions-page.test.ts`, `topic-page-content.test.ts` |
| A folder inside the brain tree is refused, and a forged page path touches no file (by reading) | `target.test.ts`, `retire.test.ts` |
| A switched machine takes no edit into a frozen store (by reading) | `tests/cli/view-frozen.test.ts` |

**Repaired by the correction `view-edit-guards`.** Each was reproduced on temporary stores.

- F1. With the view folder at the vault root, the guard of the note tools covers `about-me.md`, `decisions.md` and `pulse.md`, but not `rules.md` or a year page below `decisions/`. A note tool can append to `rules.md` or reword a rule; the next pass stores it as the owner's edit, a preference with human authority included. The guard covers every page the view writes, taken from one list, so a new page cannot be forgotten.
- F2. On a machine that has not switched to the store, the freeze marker is not in the store, and the admission of the store looks only there. `o2b view render` stores the owner's edit and exits 0 while `brain feedback` is refused. Adoption of edits and acceptance of a large edit ask `assertStoreContentWrite` first and are refused, as on a switched machine. The edited file stays as the owner left it. A pass without edits still renders.
- F3. A board family file edited to the same text again after 30 days is replaced, and `o2b view recover` lists nothing, because a version is kept once for all time. A version whose earlier record has left the recovery window is kept again. The same rule holds wherever a version is kept without being read back.
- F4. A large edit that repeats one from before a newer edit is not offered again, although the message asks the owner to edit the page again. It is offered again. No data is lost today.

**Without a test today; written first here.** "Survived" means that the guard was removed and all 84 test files that reach the view still passed (M). Whether a second guard stands behind it was not determined; the task finds out and tests the property, not the line.

| Row | Property | Today |
| --- | --- | --- |
| G1 | The writer role is looked at again under the lock of the render | survived |
| G2 | An edit whose partition is not held here is not stored as shared | survived; the appender probably refuses too |
| G3 | A private region in a log event reaches no page | survived |
| G4 | A private region or a private field of a report or a source reaches no lane page | survived |
| G5 | A private topic item reaches no page | survived |
| G6 | A private region in an answer of the board or in a decision reaches no page | survived |
| G7 | A frozen vault gets no content record from any page, on a switched and on an unswitched machine, with the view folder inside and outside the vault | fails for F2 |
| G8 | While the migration gate is held a pass writes pages, and no other vault file | writes pages (M); this records the behaviour of today |
| G9 | One configuration decides: with another brain in the environment nothing of it is read or written | holds for the command (M) |
| G10 | Two vaults in one process do not affect each other | not probed |
| G11 | Every page the view writes is closed to the note tools, with a view folder in the vault and at the vault root | fails for F1 |
| G12 | Each missing member is refused by name before the first effect | fails: without `refreshPage` a pass answers `rendered` (M) |

G7 and G11 are written with the correction. G12 turns green with Decisions 4 and 5. A row that turns out red for another reason is a fault: it is added to the correction, not repaired silently here.

View log records and claims of the writer role are written while a vault is frozen. The admission of the store exempts both by design, and this stays.

## Decision 3. Names that need no port

**Page names and page paths become facts of `core/paths`.** The view and the guard of the rules module must agree on which pages exist, so the names need one home below both. The contents of `src/core/rules/gates/view-names.ts` and `src/core/rules/gates/view-paths.ts` go into `src/core/paths/view-target.ts`, which holds the view folder already and which the door loads everywhere it is loaded. No route gains a file, and each route that loads the two files today loses them. A new file in `core/paths` would instead arrive at every hook and command. Four names of the view folder setting are declared both there and in the old file; the kernel's binding stays.

No file is moved and no shim is left. The two files are removed, `view-guard.ts` and `view-board.ts` import the door, and the group `facts` of the rules handle gives up the 19 members it took from them. No code reads those members (M).

**Five forwarding files are removed.** They hold no logic.

| File | Its importers take the names from |
| --- | --- |
| `target.ts` | the `core/paths` door for the pure forms; outside the module `src/core/config.ts` for the process forms |
| `page-path.ts` | the `core/paths` door |
| `board-names.ts` | `src/core/board/board-names.ts` |
| `writer-fold.ts` | `src/core/topics/writer-state.ts` |
| `vault-guard.ts` | no shipped importer; its test opens the group `gates` of the rules handle |

`constants.ts` stays, and takes the page names from the `core/paths` door.

## Decision 4. Ports

Each function declares a `Pick` of the port, holding only what its run uses. All ports are types in the module and are filled by the caller.

| Port | Members | Filled from |
| --- | --- | --- |
| `ViewPassHost` | `deviceId`, `vault`, `agent`, `viewTarget`, each a function of the configuration path, and `viewTargetHost` | one frozen record in `src/core/maintenance/pulse-operations.ts` |
| `ViewPassSteps` | `importLateWrites`, `collectGarbage` | the callers of the automatic pass, from the two files the pass imports today |
| `ViewRuleOperations` | `foldRuleSubjects`, `heldBackFromAboutMe`, `PERSON_FACETS` | the new read group `personRules` of the rules handle |
| `ViewRuleCheck` | `holdBackMisfiled`, `writeRuleSummary` | the group `subjects` of the rules handle |
| `PulseViewOperations` (exists) | as today | as today |

- **Values are read when they are read today.** The members of `ViewPassHost` are functions the pass calls at the points where it resolves the value now. A throttled session start therefore still calls neither the agent nor the folder resolver, and a refused folder is still reported by the pass and not by its caller.
- **`pulse-operations.ts` is loaded at every route that starts a pass** (M) and imports the configuration already, so the record adds no file. It holds functions and no value of a vault.
- **The pulse page** takes `vault` and `viewTarget` from the same record. The functions the pulse board receives keep their signatures, because the composer closes over the record.
- **The two steps.** `runAutoTransition` belongs to store migration and `collectBetweenSteps` to the runtime. The callers of the pass import them instead of the pass, so the loads stay equal. `store-migration-door` plans the first one in its second part; whichever merges second drops its edit.
- **The read group.** `subjects` loads seven files of rules, of which the hook of a session start needs one. `personRules` repeats three members over `rule-subject.ts` alone, in the form the rules handle has for read groups.
- **The dream step** receives both rule ports through `dreamPassHost`, whose callers are asynchronous (M). Two of its uses only take `healEnrichment` from the record; they take that function directly.
- **The root of the store** is still resolved by `store-paths.ts`, a file of the storage owner that reads the configuration. It stays an `exception` line and ends with that owner's declaration.
- The platform is read in two files, which rule C2 does not count as process state.

## Decision 5. Refusals

`requirePulseViewOperations` checks today only that the record is present. `pulse-board-door` turns it into a check by member; until that is merged this change checks the members the view uses itself. The ports of this change are checked the same way, with `MissingOperationError`.

1. An entry point checks every member its run needs before the first read, write or early return.
2. A catch inside the module that would turn the error into another answer rethrows it first. The check of point 1 has refused a missing member already, so nothing has been written.
3. An outside caller whose own block is best effort reports the name on standard error and goes on. The hook of a session start does this around the pass and keeps its exit code 0.

| Place | What a missing member looks like without the rule |
| --- | --- |
| `auto-render.ts`: the whole pass | an error result, which a dream pass reports as one more line |
| `dream-view-step.ts`: the check of the rules | nothing: misfiled rules stay on the page about the person |
| `render.ts`: failure of one page, the pulse page of a pass | one page reported as failed, or a note in the audit |
| `pulse-page.ts`: configured folder, location, refresh, page of a pass, note of a failure | no folder configured, `failed`, or no line at all |
| `board-family.ts`: the family | one refused line |
| `retire.ts`: removal of one page | the page stays |
| `hooks/view-render.ts`: the audit and the outermost catch | a silent hook |
| `src/cli/brain/verbs/migrate-store.ts`, `src/cli/brain/verbs/repair.ts` | a line in the log of a worker |

The remaining catch blocks guard file, lock and parse errors and call no member. Task 0.3 reads all 71 again on the merged base and records each as one of the two kinds.

## Decision 6. Loads

Total source files, and files of the unit, at each route. The projection counts what leaves and what arrives for certain.

| Route | Total / unit (M) | After (P) |
| --- | --- | --- |
| hook view render | 487 / 34 | 485: six files leave, two doors with their openers arrive |
| hook pulse reply | 533 / 34 | 362 / 5 |
| hook session end | 525 / 34 | 353 / 5 |
| hook stop, model off | 511 / 34 | about 250 fewer / 0 |
| hook active inject, own fixture | 868 / 8 | 864 |
| hook session capture, hook after a write | 491 / 0, 84 / 0 | the same |
| `o2b view` with each subcommand | 433 / 35 | 431 or fewer; the static closure of 356 falls to 352 for `render`, 248 `writer`, 251 `recover`, 272 `accept` |
| `o2b store path`, `status`, `init` | 538 / 2 | 537 |
| `o2b topic show`, `topic list` | 422 / 6 | 421, and fewer for `list` |
| `o2b brain dream`, `dream run` | 829 / 35, 824 / 35 | 827, 822 |
| `o2b brain migrate-store --status` | 723 / 34 | 721 |
| `o2b brain doctor`, `brain status` | 993 / 4, 1038 / 4 | 988, 1033 |
| `o2b brain pulse --json` | 471 / 7 | 467 |
| tools `brain_topic`, `brain_status`, `brain_pulse` | 1496, 1524, 1494 / 36 | at least 2 fewer |
| `o2b settings list`, `o2b --version`, `brain repair --help` | 360 / 0, 122 / 0, 306 / 0 | the same |

- **Arrivals.** `index.ts` and `open.ts` of the view where an importer moves to its door, and the same two files of rules where a pass is started and they are not loaded yet. Nothing else may arrive.
- **The order of the work follows from this.** The two name files and the five forwarders leave first; only then have the routes room for the doors.
- **`o2b store init`** has room for one file and a door needs two. It keeps a recorded edge (Decision 7).
- **Not traced:** the workers of the repair and the migration, a successful `store init`, a successful topic page of the tool, and the stop hook with the model on. Task 0.2 traces them on temporary stores.

A pin is lowered where files leave and is never raised.

## Decision 7. The door

`index.ts` exports `openView` and types. `open.ts` has `groups` and one method per group, each with literal relative dynamic imports.

| Group | Holds |
| --- | --- |
| `pass` | `runViewPass` |
| `auto` | `runAutoViewPass`, `describeAutoView`, `autoViewAudit` |
| `dreamStep` | `viewDreamPassStep` |
| `writer` | `claimViewWriter`, `requestViewWriter`, `readViewWriter` |
| `recover` | `listReplacedVersions`, `VIEW_RECOVER_DAYS` |
| `accept` | `keptLargeEdit`, `isLargeEdit`, `applyLargeEdit` |
| `topicPage` | `runTopicShowWithPage` |

The door test pins the members and the files of each group. Names that only tests import get no place in the door; tests keep their recorded edges.

**Importers that move:** `hooks/view-render.ts`, `src/cli/view.ts`, `src/cli/topic.ts`, `src/cli/brain/verbs/repair.ts`, `src/cli/brain/verbs/migrate-store.ts`, `src/mcp/brain/topic-tools.ts` and `src/core/upkeep/maintenance/dream-pass-steps.ts`, whose callers pass the opened group. Each opens its group inside the asynchronous function that uses it. `o2b view` opens the group of its subcommand and no other. The handler of the tool is synchronous today and becomes asynchronous here or in `topics-door`, which needs the same.

**Importers that stop:** the three audit hooks, which take `deviceHookAuditDir` from the hook library; `src/mcp/brain/device-path.ts` and `src/core/delivery/store-location.ts`, which take the folder names from their owners; and `src/core/brain/doctor/board-check.ts`, which does the same and takes `VIEW_RENDER_KIND` from `src/core/board/constants.ts`, where it is declared.

**Recorded edges**, with the disposition of `docs/module-graduation.md`:

| Importer | Edge to | Disposition |
| --- | --- | --- |
| `src/core/maintenance/pulse-operations.ts` | `pulse-page.ts` | 3: a synchronous record; ends when the operations of the pulse board are loaded on demand |
| `src/cli/store.ts`, `src/core/upkeep/init-store.ts` | `writer.ts` | 5: synchronous, and no room for two files |
| `src/cli/store-migration-host.ts` | `writer.ts` | 3: `store-migration-door` makes this host asynchronous |
| `src/mcp/resources-topic-readers.ts` | `topic-show.ts` | 5: a synchronous reader of resources |
| `src/core/brain/doctor/view-writer-check.ts` | `constants.ts` | 3: when the doctor is declared |
| `scripts/store-golden.ts` | the pass and the claim | development, not shipped |

## Decision 8. Declaration, records and contract page

- `module.json`: `layer` `domain`, `tier` 1, `allow` the `allow` lines printed after Decisions 3 and 4, one `exceptions` entry per remaining `exception` line. In the catalogue row the units that are not declared stay as planned.
- The level is the one the report prints. Conditions that stay unmet are stated in the pull request with the change expected to meet them.
- The row of `docs/module-store-remainder.md` that plans `SETTING_VIEW_ABOUT_ME_LIMIT` for the view is kept or corrected by what its readers are on the merged base.
- `docs/modules/core/view.md`, at most 80 lines, has the promises and the state the module owns: the pages of the view folder, the view log records and claims in the store, and in the device-local folder of a store the page checksums, the file stats and the stamp of the automatic pass. It has no `## Exceptions`.

The seven promises:

1. Only the device that holds the writer role writes pages, and the role moves only with human authority.
2. A page is a function of the store: the same records give the same bytes, a repeated pass writes nothing, and a record in quarantine reaches no page.
3. Private text and private fields reach no page of a shared folder, and a private edit never lands in a shared partition.
4. Nothing the owner wrote is replaced before it is kept; only the owner accepts a large deletion; the text of an agent never gets the owner's authority.
5. Pages stay in the view folder, and a file that is not the view's is not taken over.
6. A frozen vault takes no edit, a held migration gate changes nothing outside the pages, and a pass past its budget defers whole pages.
7. Values and operations come from the caller, a missing one is refused by name before any effect, and vaults do not affect each other.

## Decision 9. Tests

- `tests/contract/view-door.test.ts` pins the inventory, the files of each group, the closure, the identity of members and the recorded edges with their dispositions.
- `tests/contract/view-loads.test.ts` pins the routes of Decision 6.
- `tests/contract/view-promises.test.ts` has one part per promise, through the door; `tests/contract/view-two-vaults.test.ts` holds G9 and G10.
- In `tests/core/view/`, `missing-operation.test.ts` is a table of every entry and member, `private-pages.test.ts` holds G2 to G6, `writer-under-lock.test.ts` G1, and `frozen-vault.test.ts` G7 and G8.
- `tests/contract/view-characterization.test.ts` and `tests/cli/view-door.test.ts` keep every assertion and only pass the new ports.
- Censuses move with the code they count; no count is loosened.
- Every guard and promise has one recorded disabled-behaviour run.

## Risks

- **`auto-render.ts` is edited by three changes.** Each adds a parameter or a member. The second to merge rebases; none needs the result of another.
- **A file of the kernel grows with the view.** It takes names and path checks only. A rule of what a page contains stays in the view.
- **Two guards may stand behind one property.** Then removing one proves nothing. The disabled-behaviour run removes both.
- **The projection of loads is static.** Only the traces of section 7 of the tasks decide. An importer that raises a total goes back to its recorded edge, and the design is corrected.

## Open questions

None needs an answer before coding. Whether a held migration gate should stop page writes inside the vault is a question of behaviour that this change does not decide; G8 records the behaviour of today. Recorded edges of disposition 5 are dated with the merge and read again when the module catalogue is next revised.
