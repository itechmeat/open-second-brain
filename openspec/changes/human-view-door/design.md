# Design

## Context

`src/core/view/` renders the store into pages, reads the owner's edits back, keeps replaced versions, and decides which device may write. The catalogue gives it layer `domain` and tier 1.

M is a measurement, P a projection from the import graph. Loads were traced in a fresh process per route on the base with `view-edit-guards`. Task 0.2 repeats every figure on the merged base.

| Fact | Figure |
| --- | --- |
| Files, lines | 40, 9867; above 700 lines are `render.ts` 825 and `corrections.ts` 776 (M) |
| Inner files of declared modules it imports | 6, all of rules: `rule-subject.ts`, `rule-classify.ts`, `rule-subject-summary.ts`, and under `gates/` `view-names.ts`, `view-paths.ts`, `view-guard.ts` (M) |
| Host files it imports | 2: `src/core/config.ts`, `src/core/runtime/collect-garbage.ts` (M) |
| `exception` lines | 63: 30 store and storage files, 12 pulse, 10 topics, 4 board, the 2 host files, and one each of the dream, store migration, atomic writes, quoting and delivery shaping (M) |
| Later modules, shims | 0, 0 (M) |
| Declared modules it depends on (`allow` lines) | 6: fs, integrity, paths, rules, store-engine, text (M) |
| Carried baseline entries | 8, all of D1 and all into rules (M) |
| Names and edges from outside | 36 names; 316 edges, 286 of them from tests (M) |
| `require`, dynamic import, child process, changing module state | none (M) |
| Process state | the platform, read in `default-folder.ts` and `pulse-page.ts` (M) |
| Catch blocks | 72 (M) |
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

**Preconditions.** `search-door`, which brings `MissingOperationError` and `requireOperationFacts`, and `view-edit-guards`. Both are in the base. The figures of this section and of Decision 6 were taken on them; Decision 10 holds what changed when the dream and the topics were declared, with the figures of the present base.

## Decision 1. One pull request

| Work | Acceptance | A violation that must fail |
| --- | --- | --- |
| Missing safety tests | every row of Decision 2 has a passing test | the guard of the row removed |
| Names, ports, refusals | no `inner` and no `host` line of `core/view` | one member left out at one entry |
| Door and declaration | the gate accepts the module; the door closure is two files | a value exported by the door |
| Importers and loads | the limits of Decision 6 | the renderer imported again in `hooks/pulse-reply.ts` |

A second pull request would only merge a module with half of its ports. `view-edit-guards` stays a change of its own because it alters what is stored and refused, while this one states that no result changes.

**No neighbour was waited for.** The slices were written with imports of topics, the task board, the pulse board, the dream and store migration as `exception` lines. The dream, the topics and both boards are declared now, and the view reaches them by their doors or through ports (Decisions 10 and 11).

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
| A machine without a store or a device id runs nothing and mints nothing (by reading) | `auto-render.test.ts` |
| The earlier default folder is renamed, or removed once the new one holds each of its pages, and is kept with a file or an edit the view does not hold (by reading) | `default-folder.test.ts` |
| A sync conflict copy of a page is stored before it is taken out (by reading) | `view-render.test.ts`, `board-restore.test.ts` |
| A large deletion is applied only by the owner's acceptance of that version | `accept.test.ts` |
| Below local reach a topic page is marked as text written by agents | `tests/mcp/brain-topic.test.ts` |
| A repeated pass writes nothing (by reading) | `view-render.test.ts` |
| What the owner wrote is captured before it is replaced (by reading) | `page-io.test.ts`, `corrections.test.ts`, `view-kept-versions.test.ts`, `view-edit-provenance.test.ts`, `retire.test.ts` |
| A record in quarantine reaches no page (by reading) | `decisions-page.test.ts`, `topic-page-content.test.ts` |
| A folder inside the brain tree is refused, and a forged page path touches no file (by reading) | `target.test.ts`, `retire.test.ts` |
| A frozen store takes no edit, on a switched machine and on one that keeps its pages (by reading) | `tests/cli/view-frozen.test.ts` |
| No note tool, import or link repair writes a page whose edits count as the owner's (by reading) | `view-page-writers.test.ts`, `view-page-destinations.test.ts` |

**Repaired by `view-edit-guards`, on the base.** Its specification `view-edit-authority` binds the details. The promises of this change restate only what the module must keep.

- F1. A tool of an agent could write `rules.md` or a year page with the view folder at the vault root, and the next pass stored the text as the owner's. Every writer refuses such a page now.
- F2. A frozen vault took an edit on a machine that has not switched to the store. `assertEditsAdmitted` refuses it before the first record, also while a migration holds the vault.
- F3. A board family file edited to the same text again was replaced without a recoverable version. `keptAlready` keeps it again.
- F4. A large edit made again after a newer edit was not offered again. It is.

**Repaired on this branch, each in a commit of its own.** All were there before the module; F7, F8 and F10 were left open by the repairs above.

- F5. The old copy of a page the pass removed was deleted with the earlier default folder, an edit of the owner in it included. It keeps that folder now.
- F6. A shared correction or addition with a private region reached its page. It is left out, as every other family is.
- F7. A save that landed while a page was replaced was lost when it could not be stored: a second save under a freeze, a private text without the partition. Pages and board files give it back.
- F8. Bytes kept once were not kept again after 30 days when no render had stood since. They are.
- F9. The freeze of a vault with no pages was looked up in the state of the brain the environment names. The configuration of the pass decides.
- F10. An export overwrote a page through a link of another name, and judged the view of the default configuration. Both are refused.
- F11. A note that quotes the id line of a page in a code block could not be written. It can.
- F12. An edited page under a freeze held back every page after it. The others render, and the pass then fails with the refusal.
- F13. The import of late writes and the purge of the board page asked for the default configuration, in a pass that was given another. The whole automatic pass runs under the given one.

**Without a test today; written first here.** "Survived" means that the guard was removed and all 84 test files that reach the view still passed (M). Whether a second guard stands behind it was not determined; the task finds out and tests the property, not the line.

| Row | Property | Today |
| --- | --- | --- |
| G1 | The writer role is looked at again under the lock of the render | survived |
| G2 | An edit whose partition is not held here is not stored as shared | survived; the appender probably refuses too |
| G3 | A private region in a log event reaches no page | survived |
| G4 | A private region or a private field of a report or a source reaches no lane page | survived |
| G5 | A private topic item reaches no page | survived |
| G6 | A private region in an answer of the board or in a decision reaches no page | survived |
| G7 | A frozen vault gets no content record from a page, with the view folder inside the vault as well as outside it | outside held by `tests/cli/view-frozen.test.ts`, inside by no test |
| G8 | While the migration gate is held a pass into a view folder inside the vault is refused and changes nothing, a pass into a folder elsewhere writes its pages and no vault file, and an edit is refused and stays on its page | the base wrote the pages inside the vault (M); the correction came with the pulse board (F5 of its design) |
| G9 | One configuration decides: with another brain in the environment nothing of it is read or written | holds for the command (M) |
| G10 | Two vaults in one process do not affect each other | not probed |
| G11 | Every page the renderer writes is one the guard names, so a page added to the renderer alone fails a test | held for the pages of one fixture by `view-page-writers.test.ts` |
| G12 | Each missing member is refused by name before the first effect | fails: without `refreshPage` a pass answers `rendered` (M) |

G12 turns green with Decisions 4 and 5. A row that turns out red for another reason is a fault: it is repaired in a commit of its own that says so, not silently.

View log records and claims of the writer role are written while a vault is frozen. The admission of the store exempts both by design, and this stays.

## Decision 3. Names that need no port

**Page names and page paths become facts of `core/paths`.** The view and the guard of the rules module must agree on which pages exist, so the names need one home below both. The contents of `src/core/rules/gates/view-names.ts` and `src/core/rules/gates/view-paths.ts` go into `src/core/paths/view-target.ts`, which holds the view folder already and which the door loads everywhere it is loaded. No route gains a file, and each route that loads the two files today loses them. A new file in `core/paths` would instead arrive at every hook and command. Four names of the view folder setting are declared both there and in the old file; the kernel's binding stays.

`src/core/board/constants.ts` and `src/core/topics/constants.ts` keep copies of some of these names for their own modules. The equality test covers them, so the copies cannot drift.

`pageFileInside` reads links on disk, so the header of `view-target.ts` and the contract page of `core/paths` say that the page path checks read the file system, as `note-path.ts` does.

No file is moved and no shim is left. The two files are removed, `view-guard.ts` and `view-board.ts` import the door, and the group `facts` of the rules handle gives up the 19 members it took from them. No code reads those members (M).

**Five files are removed.** Four only forward names. `vault-guard.ts` also declares two host wrappers, `viewFolderInVault` and `viewFolderRefusal`, which nothing imports; they are dead code and go with it.

| File | Its importers take the names from |
| --- | --- |
| `target.ts` | the `core/paths` door for the pure forms; outside the module `src/core/config.ts` for the process forms |
| `page-path.ts` | the `core/paths` door |
| `board-names.ts` | `src/core/board/board-names.ts` |
| `writer-fold.ts` | `src/core/topics/writer-state.ts` |
| `vault-guard.ts` | no shipped importer; its tests open the group `gates` of the rules handle |

`constants.ts` stays, and takes the page names from the `core/paths` door.

## Decision 4. Ports

Each function declares a `Pick` of the port, holding only what its run uses. All ports are types in the module and are filled by the caller.

| Port | Members | Filled from |
| --- | --- | --- |
| `ViewPassHost` | `deviceId`, `vault`, `agent`, `viewTarget`, each a function of the configuration path, and `viewTargetHost` | one frozen record in `src/core/maintenance/pulse-operations.ts` |
| `ViewPassSteps` | `importLateWrites`, `collectGarbage` | the callers of the automatic pass, from the two files the pass imports today |
| `ViewRuleOperations` | `foldRuleSubjects`, `heldBackFromAboutMe`, `PERSON_FACETS` | the new read group `personRules` of the rules handle |
| `ViewTopicOperations` | the fold of the topics, what their pages show and are named, and the reads of the writer role a pass uses | the groups `fold`, `pages` and `viewWriter` of the topics handle |
| `ViewWriterRole` | `appendSetting`, `assertClockShape`, `readViewWriter` | the group `viewWriter` of the topics handle |
| `ViewTopicPageOperations` | `runTopicShow` and the members of `pages` one topic page needs | the groups `show` and `pages` of the topics handle |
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

`requirePulseViewOperations` checks today that the record and its `launch` record are present and raises `PulseViewOperationsError` or `PulseLaunchOperationsError`. A test pins both classes, and they stay. A present record without a member the run needs raises `MissingOperationError`, as every port of this change does, whether the record is missing or a member of it. `pulse-board-door` turns `requirePulseViewOperations` into a check by member; until that is merged this change checks the members the view uses itself. The three classes share no base but `TypeError`, so a rethrow names all three, through one predicate of the module.

1. An entry point checks every member its run needs before the first read, write or early return. The step of a dream pass is checked when it is built (`viewDreamPassStep`), so a dream pass without a member is refused before its first write and never ends half done. `runAutoViewPass` raises only from its entry check.
2. A catch inside the module that would turn the error into another answer rethrows it first. The check of point 1 has refused a missing member already, so nothing has been written.
3. An outside caller whose own block is best effort reports the name on standard error and goes on. The hook of a session start does this around the pass and keeps its exit code 0.

| Place | What a missing member looks like without the rule |
| --- | --- |
| `auto-render.ts`: the whole pass | an error result, which a dream pass reports as one more line |
| `dream-view-step.ts`: the check of the rules | nothing: misfiled rules stay on the page about the person |
| `src/core/pulse/snapshot.ts`, `src/core/pages/pulse/watch.ts`: the refresh of the page by the board and its service | one note of a failure; outside this unit, and refused before by the check of the pulse entry once that is by member |
| `render.ts`: failure of one page, the pulse page of a pass | one page reported as failed, or a note in the audit |
| `pulse-page.ts`: configured folder, location, refresh, page of a pass, note of a failure | no folder configured, `failed`, or no line at all |
| `board-family.ts`: the family | one refused line |
| `retire.ts`: removal of one page | the page stays |
| `hooks/view-render.ts`: the audit and the outermost catch | a silent hook |
| `src/cli/brain/verbs/migrate-store.ts`, `src/cli/brain/verbs/repair.ts` | a line in the log of a worker |

The remaining catch blocks guard file, lock and parse errors and call no member. Task 0.3 reads all 72 again on the merged base and records each as one of the two kinds.

## Decision 6. Loads

Total source files, and files of the unit, at each route. The projection counts what leaves and what arrives for certain.

| Route | Total / unit (M) | After (P) |
| --- | --- | --- |
| hook view render | 487 / 34 | 486: six files leave, `ports.ts` and two doors with their openers arrive |
| hook pulse reply | 533 / 34 | 363 / 6 |
| hook session end | 525 / 34 | 354 / 6 |
| hook stop, model off | 511 / 34 | about 250 fewer / 0 |
| hook active inject, own fixture | 868 / 8 | 865 |
| hook session capture, hook after a write | 491 / 0, 84 / 0 | the same |
| `o2b view` with each subcommand | 418 / 35 | 416 or fewer; the static closure of 356 falls to 352 for `render`, 248 `writer`, 251 `recover`, 272 `accept` |
| `o2b store path`, `status`, `init` | 523 / 2 | 522 |
| `o2b topic show`, `topic list` | 407 / 6 | 406, and fewer for `list` |
| `o2b brain dream`, `dream run` | 814 / 35, 809 / 35 | 812, 807 |
| `o2b brain migrate-store --status` | 708 / 34 | 706 |
| `o2b brain doctor`, `brain status` | 979 / 4, 1024 / 4 | 974, 1019 |
| `o2b brain pulse --json` | 456 / 7 | 453 |
| tools `brain_topic`, `brain_status`, `brain_pulse` | 1496, 1524, 1494 / 36 | at least 2 fewer |
| `o2b settings list`, `o2b --version`, `brain repair --help` | 344 / 0, 122 / 0, 290 / 0 | the same |

- **Arrivals.** `ports.ts`, the file of the ports and their checks, wherever a file of the pass is loaded. `index.ts` and `open.ts` of the view where an importer moves to its door, and the same two files of rules where a pass is started and they are not loaded yet. Nothing else may arrive.
- **Measured with the door**, against the base of this change: hook view render 486, pulse reply 363, session end 354, stop 265, active inject 865 in its own fixture; `o2b view writer` 312, `recover` 316, `render` 415; `store path` 522; `topic show` 406, `topic list` 398; `brain dream` 813, `dream run` 808; `migrate-store --status` 627; doctor 974, status 1019, `pulse --json` 453; the topic tool 1468, and 1470 for the page of a topic. No route is above its base.
- **Accepted loads.** `accepted-loads.json` lists the additions the door rule does not admit. `ports.ts` arrives where a pass is loaded: its checks run at the entry and cannot be loaded later. `hooks/lib/device-audit-dir.ts` replaces 34 files of the view in three hooks. Decisions 10 and 11 name the openers of the other modules.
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
| `writer` | `claimViewWriter`, `requestViewWriter` |
| `recover` | `listReplacedVersions`, `VIEW_RECOVER_DAYS` |
| `accept` | `keptLargeEdit`, `isLargeEdit`, `applyLargeEdit` |
| `topicPage` | `runTopicShowWithPage` |

The door test pins the members and the files of each group. Names that only tests import get no place in the door; tests keep their recorded edges.

**Importers that move:** `hooks/view-render.ts`, `src/cli/view.ts`, `src/cli/topic.ts`, `src/cli/brain/verbs/repair.ts`, `src/cli/brain/verbs/migrate-store.ts`, `src/mcp/brain/topic-tools.ts` and `src/core/upkeep/maintenance/dream-pass-steps.ts`, whose callers pass the opened group. Each opens its group inside the asynchronous function that uses it, through a literal dynamic import of the door, so a command that opens no group loads no file of the door. `o2b view` opens the group of its subcommand and no other. The handler of the tool is synchronous today and becomes asynchronous here or in `topics-door`, which needs the same.

**Importers that stop:** the three audit hooks, which take `deviceHookAuditDir` from the hook library; `src/mcp/brain/device-path.ts` and `src/core/delivery/store-location.ts`, which take the folder names from their owners; and `src/core/brain/doctor/board-check.ts`, which does the same and takes `VIEW_RENDER_KIND` from `src/core/board/constants.ts`, where it is declared.

**Recorded edges**, with the disposition of `docs/module-graduation.md`:

| Importer | Edge to | Disposition |
| --- | --- | --- |
| `src/cli/store.ts` | `writer.ts` | 5: synchronous, and no room for two files |
| `src/cli/store-migration-host.ts` | `writer.ts` | 3: the functions of this host are synchronous; ends with `store-migration-door` |
| `src/mcp/resources-topic-readers.ts` | `topic-show.ts` | 5: a synchronous reader of resources |
| `src/core/brain/doctor/view-writer-check.ts` | `constants.ts` | 3: when the doctor is declared |
| `scripts/store-golden.ts` | the pass and the claim | development, not shipped |

## Decision 8. Declaration, records and contract page

- `module.json`: `layer` `domain`, `tier` 1, `allow` the `allow` lines printed after Decisions 3 and 4, one `exceptions` entry per remaining `exception` line. In the catalogue row the units that are not declared and that the module imports stay as `intended`; `core/store-migration` leaves the row, because the step that needed it is now the caller's, and joins the row of `core/upkeep`, which hands the step in.
- The level is the one the report prints. Conditions that stay unmet are stated in the pull request with the change expected to meet them.
- The capability `rules-light-door` is not in `openspec/specs/` yet: open changes add and modify it. This change modifies the text `search-door` leaves, and is archived after it, the order `search-door` itself states for its own deltas.
- The row of `docs/module-store-remainder.md` that plans `SETTING_VIEW_ABOUT_ME_LIMIT` for the view is kept or corrected by what its readers are on the merged base.
- `docs/modules/core/view.md`, at most 80 lines, has the promises and the state the module owns: the pages of the view folder, the view log records and claims in the store, and in the device-local folder of a store the page checksums, the file stats and the stamp of the automatic pass. It has no `## Exceptions`.

The seven promises:

1. Only the device that holds the writer role writes pages, and the role moves only with human authority.
2. A page is a function of the store: the same records give the same bytes, a repeated pass writes nothing, and a record in quarantine reaches no page.
3. Private text and private fields reach no page of a shared folder, and a private edit never lands in a shared partition.
4. Nothing the owner wrote is replaced before it is kept; only the owner accepts a large deletion; the text of an agent never gets the owner's authority.
5. Pages stay in the view folder, and a file that is not the view's is not taken over.
6. A frozen vault takes no edit: the page keeps it, and one the view does not read line by line is kept for recovery only; a held migration gate changes no file of the vault, and a pass past its budget defers whole pages.
7. Values and operations come from the caller, a missing one is refused by name before any effect, and vaults do not affect each other.

## Decision 9. Tests

- `tests/contract/view-door.test.ts` pins the inventory, the files of each group, the closure, the identity of members and the recorded edges with their dispositions.
- `tests/contract/view-loads.test.ts` pins the routes of Decision 6.
- `tests/contract/view-promises.test.ts` has one part per promise, through the door; `tests/contract/view-two-vaults.test.ts` holds G9 and G10.
- In `tests/core/view/`, `missing-operation.test.ts` is a table of every entry and member, `private-pages.test.ts` holds G2 to G6, `writer-under-lock.test.ts` G1, and `frozen-vault.test.ts` G7 and G8.
- `tests/contract/view-characterization.test.ts` and `tests/cli/view-door.test.ts` keep every assertion and only pass the new ports.
- Censuses move with the code they count; no count is loosened.
- Every guard and promise has one recorded disabled-behaviour run.

## Decision 10. On top of the dream and the topics

`core/dream` and `core/topics` are declared on the base this change is merged into, so an import of one of their inner files by the view is forbidden and cannot be recorded.

- **The topics come as a port.** The view uses their operations in synchronous code, so each caller opens the groups and hands them in, as it does with the rules. The door of the topics exports the few constants a table of the view reads at load. A static export of the functions was left out: every route that loads the door would load the fold.
- **The writer role is an input.** `ensureBrainStore`, `storeMigrationHost` and the claim of `o2b store init` stay synchronous and take the role from their asynchronous caller. Store creation checks it before its first write, so no store is left without its claim.
- **The doctor** reads the role through its policy operations. The check of the view writer absorbs a failure, so the two passes that run it check the members first.
- **`readViewWriter` leaves the view door.** It belongs to the topics, and its callers take it from there.

**Accepted loads.** The door of the topics and its opener arrive at the load points of store creation, store migration, the update command and the start hook, where the files of the writer role and the fold leave the static closure. `accepted-loads.json` lists the opener there. The check of the writer role stands in `writer.ts` and not in `ports.ts`, so that making a store loads no file of a pass. No load point holds more files than on the base with the topics.

Two rules of the merged branches contradicted each other for an edit that is kept for recovery only, met on a frozen vault: a large deletion, or an edit of a file of the board family. This change left the file as it was; the accepted capability `view-edit-authority` keeps the bytes for recovery and renders the file back. The accepted rule holds, and nothing of the owner's is lost by it. From this change stay: the pages beside an edited page are rendered, a private save on a machine without the private partition goes back under its name, an edit that cannot be stored now lies beside the page as a conflict copy instead of under a hidden name (Decision 12 has the one that can never be stored), and a raced edit of a board file goes back when it cannot be stored.

The loads stand in Decision 11, measured with all five modules.

## Decision 11. On top of the task board and the pulse board

`core/board` and `core/pulse` are declared on the same base, so the view imports no inner file of theirs, and they import none of the view.

- **Both boards come as ports.** A pass uses them in synchronous code, so its caller hands them in: `ViewBoardOperations` with the page names, the columns, the marks and the projection of the task board, and `ViewPulseOperations` with the render, the names and the lock of the pulse page. `src/core/maintenance/pulse-operations.ts` opens the groups and builds both records, and takes the page of the pulse board from the view door. That record is asynchronous now, which ends the last edge of the composer into `pulse-page.ts`.
- **One form of the writer role.** Both changes had taken it from the caller. The form of Decision 10 stays: the group `viewWriter` of the topics handle. No file of the view forwards it.
- **New groups.** The task board gains `names` and `view`; the group `board` of the pulse board gains the check of the operations a refresh receives. The door of the task board exports `VIEW_RENDER_KIND`, the kind of a render record the view writes.
- **The doctor** takes the two name functions of the board family from its callers, as it takes the writer role, and checks them before its first read.
- **A held migration gate.** The two changes answered differently for a view folder outside the vault. A pass into a view folder inside a vault that a migration holds is refused before it writes. A folder outside the vault holds no file the migration reads, so its pages are rendered and no file of the vault changes. G8 states this rule.

`requireViewPassPorts` checks the members of both boards with the others and names the entry and the member before the first read.

**Accepted loads.** `accepted-loads.json` gains the opener of the task board at the commands that run the doctor and at `brain trigger`, and the opener of the pulse board at the start hook and at the commands that install, set up, update or remove Open Second Brain. The inner files of both boards leave those points, and none of them holds more files than before. Entries of files that no longer arrive are gone from the lists of all five changes.

Loads, traced on `origin/main` and on this change with the same fixture:

| Route | `origin/main` | This change |
| --- | --- | --- |
| `o2b view writer` | 424 | 260 |
| `o2b view recover` | 424 | 289 |
| `o2b view render` | 424 | 415 |
| `o2b store path` | 529 | 506 |
| `o2b topic list` | 413 | 336 |
| `o2b brain dream --dry-run` | 820 | 799 |
| `o2b brain migrate-store --status` | 713 | 604 |
| `o2b brain doctor` | 985 | 969 |
| `o2b brain pulse --json` | 462 | 382 |
| hook `view-render` | 487 | 486 |
| hook `pulse-reply` | 533 | 294 |
| hook `pulse-session-end` | 525 | 283 |
| hook `stop-log-guardrail` | 511 | 237 |
| hook `active-inject` | 841 | 821 |
| tool `brain_topic`, list and show | 1496, 1496 | 1382, 1385 |

The render hook held 482 files with both boards behind doors and the view without them. It opens the doors of both boards for the pass now, which brings four files.

## Risks

- **`auto-render.ts` is edited by three changes.** Each adds a parameter or a member. The second to merge rebases; none needs the result of another.
- **A file of the kernel grows with the view.** It takes names and path checks only. A rule of what a page contains stays in the view.
- **Two guards may stand behind one property.** Then removing one proves nothing. The disabled-behaviour run removes both.
- **The projection of loads is static.** Only the traces of section 7 of the tasks decide. An importer that raises a total goes back to its recorded edge, and the design is corrected.

## Open questions

None. Recorded edges of disposition 5 are dated with the merge and read again when the module catalogue is next revised.

## Decision 12. After the review of the joined modules

- **An edit this machine can never store.** As a conflict copy it was captured, refused and restored by every later pass, so its page was never rendered again. It goes to `view/held-edits/` in the device-local state, mode 0600, which no sync tool carries and no pass reads. The pass names the file once: in its notice, or in its error when it fails. A board file behaves the same. An edit that could be stored later still becomes a conflict copy. When the device-local file cannot be written, the edit keeps its temp name in the view folder, which no pass reads either.
- **A conflict copy a sync tool delivers** with private text on such a machine is refused where it lies, as before: the tool may still deliver it to a machine that holds the partition.
- **The migration gate** is asked before each group of writes: the rename of the default folder, each page before its bytes are read and again before it is replaced or removed, each conflict copy before it is taken, and the settling of the default folder. A group that has begun is finished, so no page is left away from its name. The pulse page is asked for under its own lock, right before it is placed. The gate is a file, so a migration that takes it between the question and the rename of one page is not excluded; every other writer of the vault has the same instant.
- **A page behind a broken fence.** The id line counts as a quotation only inside a code block that is closed and holds no other opening line of its own kind.

## Decision 13. On top of the upkeep module

`core/upkeep` is declared on the base, so neither it nor the boards and the view import an inner file of the other.

- **The steps of a dream pass.** `dream-pass-steps.ts` of upkeep opens the doors of the task board, the rules, the topics and the human view. The task board gains the group `passStep` with the step of the daily pass. The page of the pulse board comes from the caller, because the record that builds it lies in the host layer.
- **The registration of the board's work** lies in `src/core/maintenance/board-dream-work.ts`. An entry that starts a pass or reads the queue loads it. `boardDreamInputs` refuses by its own name while the work is not registered, so a forgotten import cannot fold a card with the traits of no operation.
- **The maintenance command** loads the registration and the record of the host only when the lane runs; its status reads neither.
- **What stays.** `core/upkeep` keeps one new exception, `store-migration/auto-transition.ts`, until `core/store-migration` is declared. The digest, the briefs, the doctor, the pages of a browser and the installer read inner files of the boards, the view and upkeep in synchronous code or while they load. Those edges are recorded and end when the reader is declared or takes its input as a port. No declared module among upkeep, the boards and the view holds an inner edge to another.

Loads, traced on `origin/main` with the upkeep module and on this change, with the same fixture:

| Route | `origin/main` | This change |
| --- | --- | --- |
| `o2b view writer` | 422 | 258 |
| `o2b view recover` | 422 | 287 |
| `o2b view render` | 422 | 413 |
| `o2b store path` | 524 | 501 |
| `o2b topic list` | 411 | 333 |
| `o2b brain dream --dry-run` | 816 | 795 |
| `o2b dream run`, `dream status` | 813, 700 | 788, 499 |
| `o2b brain maintenance status` | 503 | 386 |
| `o2b brain note` | 397 | 336 |
| `o2b brain migrate-store --status` | 707 | 598 |
| `o2b brain doctor` | 975 | 959 |
| `o2b brain pulse --json` | 459 | 378 |
| `o2b brain board`, every subcommand | 473 | 462 |
| `o2b brain digest`, `brain morning-brief` | 539, 505 | 514, 467 |
| `o2b brain today`, `brain weekly` | 435, 370 | 429, 364 |
| hook `view-render` | 484 | 483 |
| hook `pulse-reply` | 530 | 292 |
| hook `pulse-session-end` | 522 | 281 |
| hook `stop-log-guardrail` | 508 | 235 |
| hook `active-inject` | 835 | 815 |
| hook `session-capture` | 492 | 485 |
| tool `brain_topic`, list and show | 1415, 1415 | 1330, 1333 |

The tables of Decisions 6 and 11 hold the figures of their own bases.

## Decision 14. On top of the installers and the serving unit

`core/install` and `core/serving` are declared on the base, as `host-group-doors` designs them, so neither they nor the boards and the view import an inner file of the other.

- **The creation of a store takes both claims from the caller.** `ensureBrainStore` holds no import of the view, the topics or the dream. The caller passes the claim of the view writer, the operations of that role from the topics door, and, for a new brain, the claim of the dream owner. A claim or a member of the role that is missing is refused by name before the configuration is read and before anything is written. An init without a vault is refused the same way before it creates a store.
- **The commands open the doors** of the view, the topics and the dream only where a store can be created. `o2b brain init` with a vault opens none of them. The switch from files to a store binds no dream owner, as before.
- **The digest and the dream executor** refuse to start while the work of the task board is not registered, each by its own name: `renderDigest` before it reads the store, `serveDreamExecutor` before it takes a request. Without it the queue has no operation for the work of a card, so a forgotten import would leave cards out without a word.
- **Recorded edges that end.** `install/init-store.ts` no longer reaches `writer.ts`. The installer takes a regular file from `core/fs`, and the watch of the serving unit takes the pulse board from its door.
- **What stays.** The entries take the host value of a board from `install/board-host.ts` in synchronous code. The browser pages, the briefs and the digest, the doctor, the session lifecycle, several hooks, commands and tools read inner files of the view and the boards the same way, and the commands of the installers read inner files of `core/install`. A door would add its two files to each of these routes. The edges are recorded and end when the reader is declared or takes its input as a port. No declared module among the installers, the serving unit, the view and the boards holds an inner edge to another.
- **Room for the doors.** `o2b init` opens four doors and `o2b doctor` one. Three files that every command loaded are loaded by the commands that use them: the fault guard of the tool server, the reach of the caller and the path hint of the launcher.

Loads, traced on `origin/main`, on the view and the boards alone, on the installers and the serving unit alone, and on this change, with the same fixture:

| Route | `origin/main` | View and boards | Installers and serving | This change |
| --- | --- | --- | --- | --- |
| `o2b install` | 489 | 442 | 469 | 428 |
| `o2b install --target cursor --apply --yes` | 519 | 472 | 494 | 453 |
| `o2b uninstall --target cursor` | 490 | 443 | 470 | 429 |
| `o2b setup --target grok --timezone UTC` | 497 | 450 | 477 | 436 |
| `o2b update` | 719 | 675 | 693 | 659 |
| `o2b doctor` | 244 | 235 | 238 | 234 |
| `o2b status` | 561 | 553 | 552 | 548 |
| `o2b onboarding` | 564 | 558 | 554 | 550 |
| `o2b init` | 618 | 609 | 607 | 607 |
| `o2b brain init` | 505 | 494 | 478 | 470 |
| `o2b store init` | 524 | 513 | 511 | 508 |
| `o2b store path` | 524 | 501 | 500 | 496 |
| `o2b mcp token list` | 355 | 351 | 277 | 274 |
| `o2b view writer` | 422 | 258 | 413 | 255 |
| `o2b view recover about-me.md` | 422 | 287 | 413 | 284 |
| `o2b view render` | 422 | 413 | 413 | 408 |
| `o2b topic list` | 411 | 333 | 364 | 330 |
| `o2b brain board show` | 473 | 462 | 463 | 457 |
| `o2b brain pulse --json` | 459 | 378 | 448 | 375 |
| `o2b brain digest` | 539 | 514 | 521 | 510 |
| `o2b brain today` | 435 | 429 | 426 | 424 |
| `o2b brain morning-brief` | 505 | 467 | 491 | 462 |
| `o2b brain maintenance status --json` | 447 | 329 | 440 | 326 |
| `o2b brain migrate-store --status` | 707 | 598 | 688 | 586 |
| `o2b brain upgrade` | 504 | 496 | 492 | 489 |
| hook `active-inject` | 835 | 815 | 823 | 811 |
| hook `session-capture` | 492 | 485 | 487 | 482 |
| hook `view-render` | 484 | 483 | 481 | 481 |
| hook `pulse-reply` | 530 | 292 | 524 | 292 |
| hook `pulse-session-end` | 522 | 281 | 516 | 281 |
| hook `stop-log-guardrail` | 508 | 235 | 505 | 234 |
| hook `subagent-inject` | 467 | 465 | 464 | 463 |
| tool `brain_topic`, list | 1415 | 1330 | 1356 | 1325 |
| tool `brain_board`, show | 1415 | 1320 | 1356 | 1315 |
| tool `brain_pulse`, read | 1415 | 1330 | 1356 | 1325 |
| tool `brain_dream`, dry run | 1453 | 1427 | 1440 | 1422 |

The routes of the load tests and a common list of 56 commands and tools were compared: none loads more than on any of the other three trees that has the route.
