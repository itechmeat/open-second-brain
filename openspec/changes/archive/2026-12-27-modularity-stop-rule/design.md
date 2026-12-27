# Design

Marks: M measured on the tree of this proposal, F forecast, J judged by a person. "Today" is the day the rule was written. The figures of the check are in [check.md](check.md).

## Decision 1. The rule

The planned work is over on the day all nine conditions hold on `main`.

| | Condition | Command | Today (M) | Expected after the planned changes (F) |
| --- | --- | --- | --- | --- |
| 1 | No cycle of files in any set of imports, and no import the graph cannot follow beyond the recorded ones | `bun run boundaries:report`, `fileCycles`; `edges.unresolvedDynamic` and `callers.*.unresolvedLoads` against `boundaries/callers/loads.jsonl` | 0; 2 and 5, all recorded | 0; no more than recorded there |
| 2 | One cycle of planned modules at most, with these members and no other: policy, secrets, runtime, store engine; and no more than 2 cut proposals outside the cut list | `bun run boundaries:cycles`, `moduleCycles`; the report, `cuts.unlisted`; the members are held by `tests/core/architecture/module-cycles.test.ts` | those 4; 2 | the same 4; at most 2 |
| 3 | No file of the core imports an entry unit, and at most 3 imports run between entry units | the report, `directionFaults` | 0 and 3 | 0 and 3 |
| 4 | Every row with a planned door is declared or has its reason in the table of Decision 3, and no declaration is invalid | the report, `modules.declared`, `modules.invalid` | 15, 0 | 29 less the rows without room, 0 |
| 5 | The lists of the callers cover the flat roots and the units, and the callers have no more recorded imports past a door than `caller-imports-through-doors` left | the report, `recorded.flatRoots`, `recorded.units` and the sum of `callers.*.innerEdges`, against the lines of `boundaries/callers/reasons.jsonl` in the commit that added that file | true, false; 182, no such file | true, true; 457 (the forecast was 193 to 240), and not above the file |
| 6 | Every file has an owner, and every flat-root file that stays has an end condition that has not come true | `bun run boundaries:cycles`, `unassignedFiles`; the report, `flatRootFiles`; the table of the flat files, read from the tree on the day | 62; 141 | 0; 82 to 89 |
| 7 | The evidence of every declared module of tier 2 passes | `bun run verify:models` | 6 protocols, not run for this proposal | 14 (the forecast was 6) |
| 8 | Rows with a declaration own at least 80 percent of the product changes below the entry units, and at least 67.6 percent lie in files inside a declared root | [coverage.py](coverage.py) | 46.3 and 31.4 percent | at least 83.5 and 67.6 percent |
| 9 | A release that holds all of this is out, the whole suite passed on its commit, and every change of the plan is archived | the `full-suite` run; each id of Decision 7 under `openspec/changes/archive` | no | yes |

Condition 9 has one part a program cannot decide: that no planned change was forgotten. The maintainer decides it with [open-ends.md](open-ends.md) in hand (J).

**The answer on the day the rule was written was no.** Conditions 1, 2 and 3 held. Conditions 4, 5, 6, 8 and 9 did not, and 7 was not run. All nine hold on version 2.7.0.

**Condition 4, a row without room.** The 29 are the 15 of today and the 14 that the changes of Decision 7 declare. The second pull request of `host-group-doors` declares four of them, `core/runtime`, `core/pages`, `core/project-history` and `core/maintenance`, and makes the last one depend on a measurement of its hooks. If the change that owns a row measures that a load point would gain a file, the row stays undeclared and joins the table of Decision 3 with that measurement as its reason. The number is read from the report on the day and is 29 less these rows. It is not agreed in advance, and a row without a measured reason fails the condition.

**Condition 5, a figure that rises.** The 182 become 193 to 240 although no caller takes more: each new declaration turns imports that are ordinary today into imports past a door. The bound is therefore the file that `caller-imports-through-doors` commits, one line for each import, and not the figure of today. From then on the gate refuses a new line. The forecast was made from 371 imports; the rewrite began on 693, because four more modules had been declared, and 457 stayed.

**Condition 6, a table that shrinks.** 81 of the 89 files belong to rows that are declared, and wait for room in their door. 7 wait for the declaration of install, runtime or serving, and one for that of `core/egress`. When the three are declared, each of the 7 has moved into its module, or it stays with the reason of the 81. So the figure lies between 82 and 89, and it is 88 on version 2.7.0. The table is read from the tree on the day, not copied from `caller-report-and-flat-gate`.

**Condition 7, a number that rises.** The condition asks for the evidence of every protocol and not for a count. Eight protocols came with changes merged after the rule was written, so 14 are expected and not 6.

## Decision 2. What the rule gives up

An obvious stop rule asks for more. Five of its demands were dropped, and each is a weaker promise, not a detail.

| Demand | Why it is not kept | What stands instead |
| --- | --- | --- |
| Modules are graduated | None is today, and none can be: 21 flat files of the store engine, 20 of the paths and others stay outside their root, since the doors cannot take them without a load point gaining a file | Declared, with recorded exceptions |
| No cycle between modules | The storage code imports six files of the runtime at 40 places. Each cut changes how the store finds its place | The four members are fixed by a test, and a fifth is refused |
| No command loads more than before the work | It does. See "The loads" below | No door change may add a file to a load point beyond its own base, held by the tests of each door |
| No import past a door | A light door loads two files, and most routes have no room for them. A door may not add a file to a command | The edges are recorded, each with its reason, and new ones are refused |
| 80 percent of the changes lie behind doors | They do not and will not. See below | 80 percent have an owner with a contract, and the share inside a declared root has a floor of its own |

**The 80 percent, both ways.** From 2026-09-24T00:00:00Z to 2026-12-23T00:00:00Z there were 5419 touches by 157 commits of the kinds feature, fix and performance on `main` (M). 1225 of them lie in the entry units, which are never declared, so even a perfect core could reach only 77.4 percent of the whole. The share is therefore taken of the 4194 touches below them.

| Counted | Today (M) | After the planned changes (F) | With sources, delivery and audit too | With all ten rows |
| --- | --- | --- | --- | --- |
| By the row that owns the file | 46.3 | 83.5 | 90.9 | 96.6 |
| By files inside a declared root | 31.4 | 67.6 | 75.0 | 80.5 |

The command is `python3 -I openspec/changes/archive/2026-12-27-modularity-stop-rule/coverage.py origin/main 2026-09-24T00:00:00Z 2026-12-23T00:00:00Z`. It takes the declared rows from the boundary report and the owners from the catalogue, and accepts no list of either. The forecasts are sums over its columns `touches` and `in its root`. 141 touches have no owner in the catalogue of today; `flat-file-owner-cuts` and `forwarder-removal` give them one, so the first line should come out higher (F).

The first line counts ownership and nothing else. A change in `core/store` or in a flat file of the store engine counts there, although it lies behind no door. A third of the changes lies outside every declared root, and three more doors would not repair that. The strict count reaches 80 only when every row has a door. The gap is not there: 430 touches lie in the flat roots and 321 in `core/store`, which stay outside by decision. The count by owner was chosen after both figures were known. It is defended by what it says, that the subject has an owner and a contract, and by nothing more.

Both figures have a floor. The strict floor is the forecast, 67.6 percent. Each row that condition 4 excuses lowers it by the share of that row in the column `in its root`, which is 1.1 for maintenance. The 80 percent are not lowered. If runtime, pages, project history and maintenance all stayed undeclared, the count by owner would be 79.0 percent before the 141 touches find their owners. Condition 8 could then fail, and that would be the right answer.

At the check the same two instants are used, on the tree of that day. A window that moves would measure what people worked on and not what the work reached. In the last 30 days of this window alone the forecast is 87.4 and 70.8 percent. The 90 days before the check are printed beside the condition, for the review.

**The loads.** The rule was meant to say that no load point loads more than before the work. It cannot be tested against a release: the last one before the first door change, `v2.6.4`, has no module catalogue, and `boundaries:measure -- --save <dir> --base v2.6.4` refuses it (M). So it is no condition. The commit directly before the first door change can be measured, and it shows that the sentence would be false (M). Of 271 load points that exist in both trees, 206 load fewer files today, 7 the same and 58 more. `hooks/active-inject.ts` fell from 1026 files to 704. `src/cli/main.ts` rose from 15 to 122, and `hooks/pretool-host-backup.ts` from 9 to 77. The rise came from the changes that split files to cut cycles, from the registrations per module and from some doors, in steps that each measured only their own base. What it costs in time was not measured. It is stated here so that nobody reads the green load tests as "no more than before".

**A hole in the permanent gates.** The gate refuses a new import past a door, a new target of a caller, a new flat file and a new member of the cycle. It does not refuse a new line under `exceptions` in a declaration. A probe that added one, with the import it covers, passed with `boundaries: ok` (M). Below the callers a module can therefore still start to use one more undeclared file. No gate is added: such a file has no door that could be used instead, and a refusal would force a door for every feature. The report shows the sum. It is 448 today. The nine declarations that exist on open branches add 524, and five more are specified and not yet built (F). The sum is a figure for the review and no condition. Nor does the gate see a listed file that gains a function which reaches further: the list names files, not what they do.

## Decision 3. The rows without a planned door

A row gets a door when all three hold:

1. It takes at least 4 percent of the product touches of 90 days below the entry units. That is the share of the pulse board, 4.1 percent. Or at least two faults repaired in that time came from an importer that went round what the row promises (J).
2. No load point gains a file.
3. The door ends more exceptions of other modules than its own declaration adds, or it closes a protocol of tier 2.

| Row | Files | Touches, share | Last 30 days | Fix touches, commits | Imports of callers | Exceptions a door ends, needs | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `core/sources` | 53 | 129, 3.1 % | 23 | 26, 12 | 51 | 6, 49 | Review |
| `core/delivery` | 43 | 101, 2.4 % | 19 | 24, 15 | 74 | 0, 102 | Review |
| `core/audit` | 49 | 82, 2.0 % | 2 | 12, 7 | 95 | 45, 51 | Review |
| `core/repairs` | 19 | 42, 1.0 % | 42 | 12, 3 | 9 | 0, 32 | Review |
| `core/snapshots` | 8 | 26, 0.6 % | 1 | 21, 16 | 38 | 0, 20 | Review, for its protocol |
| `core/commitments` | 25 | 76, 1.8 % | 25 | 34, 9 | 39 | 0, 33 | None |
| `core/surface` | 20 | 35, 0.8 % | 11 | 11, 3 | 26 | 1, 40 | None |
| `core/brain/temporal` | 19 | 31, 0.7 % | 5 | 5, 5 | 37 | 0, 37 | None |
| `core/egress` | 6 | 22, 0.5 % | 6 | 5, 5 | 12 | 6, 2 | None |
| `core/graph` | 8 | 8, 0.2 % | 0 | 0, 0 | 53 | 27, 2 | None |
| `core/answers`, only if `forwarder-removal` creates it | 12 | 8, 0.2 % | 2 | 1, 1 | 86 | 21, 4 | None |

All figures M, touches in the window of Decision 2 and by the owners of the catalogue of today. The owners that two planned changes add raise sources to 3.3 percent at most, and no row to 4. A fix touch is a file named by a commit of the kind fix. Many of these commits repair several subjects at once, so the column says where repairs happened and not whose fault it was. "Imports of callers" are pairs of a file of the commands, tools or hooks and a file of the row.

No row passes the first test, so no row gets a door now. The reasons that speak loudest for a door were tried first:

- **`core/sources` changes most.** It is still below the pulse board. A door would add 43 exceptions net.
- **`core/delivery` has many callers.** Only 3 imports come from a module that will be declared. A door would protect it from the commands, and the lists of the callers do that already. Its declaration would need 102 exceptions.
- **`core/audit` stands in 45 exceptions of others.** Its own declaration needs 51. It would also turn 126 imports of other modules to the door in one change. It had 2 touches in the last 30 days.
- **`core/repairs` is new.** All of its 42 touches are from the last 30 days, the time it was written. Whether it stays so busy is not known, and that is what the review is for.
- **`core/graph` and `core/egress` are the only cheap ones today.** They need two exceptions each. But 18 of the 27 exceptions for `core/graph` name forwarding files that `forwarder-removal` ends anyway, and nothing in this row was repaired in 90 days. A cheap door without a fault to prevent is the door this rule exists to refuse.
- **`core/answers` is not there yet.** `forwarder-removal` adds it as the fortieth row, for twelve files that shape answers. Its door would end 21 exceptions and need 4, the best balance of all. But 8 touches and one repair in 90 days are no reason for work. If that change does not create the row, its line is left out.

A row that condition 4 excuses joins this table with its figures of the day, the measured reason and the verdict "review".

**`core/snapshots` is the serious case.** It is the only row of tier 2 without a model. A restore replaces the brain folder, and six repairs were made for the archive and the restore alone, the last on 2026-11-21. Against a door now: 51 of its shipped imports go to 5 files, 58 more come from tests and scripts, and a door proves nothing about the order of the steps. What would prove it is a model, and a model can be written against the code where it lies: rule 14 of the verification page allows evidence before the declaration. Against a model now: on a machine that uses the brain store the archive covers local state only, and a restore touches neither vault nor store. The danger is left to machines that never switched. So the review has one question for this row: are such machines still supported? If yes, the restore gets a model, without a door. If no, the row loses tier 2. Until then, a change to the order of the restore steps brings its model along, and a declaration of this row owes the protocol first. Condition 7 does not cover this row because it is not declared, not because it needs none.

The other rows are not looked at on the review date unless Decision 6 opens them.

## Decision 4. What the check is

A document and no code.

- The conditions 1 to 7 are held by gates and tests that exist. A tenth command that repeats their figures could only disagree with them.
- Condition 8 is measured once by the script in this folder. The committed command `measure.py churn` cannot do it today: the relocation of 2026-12-20 moved the paths. Fed with the paths of the same commits and instants (`git log -z --no-merges --no-renames --name-only --pretty=format: -P --grep='\A(feat|fix|perf)[(:]'` with `--since` and `--until`), it counts 28.7 percent of the touches for no row: 17.5 in the flat roots and 11.2 in units that no longer exist (M). By the review the window begins after the moves, and the committed command is enough.
- The outcome is written to `check.md` in this folder: date, version, the figures of the nine conditions, the two instants and the commit count of condition 8 with both shares, the number of lines `reasons.jsonl` began with, and the word "holds" or "does not hold" for each. It moves into the archive with the change.

If a condition does not hold, its own change is repaired and the check waits. No module is added to make it pass. An expected figure that turns out different is corrected in the table with its reason; the condition itself changes only by the maintainer's word.

## Decision 5. Code that is touched later

The section "After the plan" of the graduation page says:

1. A pull request that only moves, declares or re-routes old code is not opened. Being old, flat or listed is no reason.
2. A feature or a fix may take an import to a door, or add a name to a door, when no load point gains a file. It does not have to. Touching a file obliges nobody to move it.
3. Rule R1 stays: a move and a change of behaviour never share a pull request. A move that a feature or a fix needs goes directly before it and names it.
4. A flat-root file moves once, into its module, on the day the door can take it.
5. The lists and the baseline shrink as a by-product. The update removes what is stale in the pull request that made it stale. Nobody works to shorten a list.
6. New code follows every rule for new code. A new unit may be a module from its first day.
7. A recorded reason or an end condition that has come true is used by the next change that edits that file, and is no work of its own.

## Decision 6. What opens the work again

Only these, and only for the row they name:

| Finding | Decided by |
| --- | --- |
| Two repaired faults within 90 days that came from going round a door or into an undeclared file of the row | The maintainer, from the changelog (J) |
| A protocol that meets a test of tier 2 appears in a row without evidence | The change that brings it, checked in review (J) |
| The review names a row by the three tests of Decision 3 | The maintainer, on 2027-03-31 |

A failing gate does not open the work. It is repaired in the change that made it fail. A wish for a better figure does not open it either.

**The review.** The maintainer, once, on 2027-03-31, with the report, the ranking of the 90 days before and the table above. It answers: does a row marked "review" pass the three tests, and are machines without the brain store still supported? A row that passes gets a change of its own. If none passes, the table is closed without a new date.

## Decision 7. Order and size

One pull request, the last one, after the release that holds the plan. Its commits keep apart what belongs apart: the archive of the merged changes, which moves many files and rewrites specifications by the tool, and the check with the rule. The rule could land earlier and the check later, but until the planned work is merged the rule would forbid that work.

**The changes of the plan.** Each must be merged and archived:

- `search-door`
- `store-migration-door`
- `dream-door`
- `topics-door`
- `task-board-door`
- `pulse-board-door`
- `human-view-door`
- `upkeep-and-diagnostics-doors`
- `host-group-doors`, both pull requests
- `store-engine-release`
- `door-names-and-rewrite-tool`
- `flat-file-owner-cuts`
- `import-path-rewrite`
- `forwarder-removal`
- `settled-file-move`
- `caller-report-and-flat-gate`
- `caller-door-gate`
- `caller-imports-through-doors`
- `given-config-path`

**Merged and only not archived.** 42 folders on `main` are in this state (M). 13 belong to the plan and are archived before the check: `claims-light-door`, `decision-model-and-claims-doors`, `link-graph-module`, `model-check-limit`, `notes-module`, `policy-door`, `portability-module`, `relocation-rules`, `rule-lifecycle-door`, `rule-writer-inputs`, `rules-light-door`, `secret-custody-door`, `sessions-module`. The other 29 are listed in [open-ends.md](open-ends.md). They go into the same pull request because the order of the archive runs across both groups. The 29 changes that reached `main` between then and version 2.7.0 are archived there as well.

In a scratch copy 37 of the 42 were archived in the order in which they reached `main` (M). Five were refused and need their delta brought up to date first: `claims-light-door`, `brain-store-and-topics`, `pulse-app-start`, `pulse-project-order` and `pulse-notices`. Only the first belongs to the plan.

**Not part of the plan.** `dream-release-coverage`, `index-dates-and-host-config`, `pulse-renumber-store`, `state-file-safety`, `topics-lifecycle-and-freeze` and `view-edit-guards` repair behaviour and are open. They, the 29 folders above and every change that is opened later do not hold up the end. `openspec list` may therefore show open changes on the day of the check; the ids above decide.

`feeder-file-move` is dropped. This change deletes its folder: an archived folder would say that the move was made. The reason stays in [open-ends.md](open-ends.md).

The change `remaining-module-doors`, which the design of `rule-lifecycle-door` announces for the rows without a door, is not written. The table of Decision 3 takes its place.

## Alternatives

- **A command that prints "finished".** It would need the two judgements as input and would run once.
- **Declare sources, delivery and audit first.** They hold 96 of the 160 undeclared files the callers reach in units without a change. It moves the strict share from 67.6 to 75.0 percent and adds about 150 exceptions net. The rule would still need a decision about the strict count.
- **No review date.** The snapshots question would then stay open without an owner.

## Risks

- The figures after the merge were forecasts. Those of conditions 5 and 7 were missed, and [check.md](check.md) gives the reasons.
- That ownership at 80 percent is enough to end the plan is an assumption until the maintainer confirms it. If the strict count has to reach 80, all ten rows need a door, and this change is written anew.
- The 4 percent was set with the present figures in view. It is anchored in a declared module, but modules with a smaller share were declared as well, for the sake of what depends on them.
- The rule can be used to refuse a sound improvement. Point 2 of Decision 5 leaves the way open inside a feature or a fix.
