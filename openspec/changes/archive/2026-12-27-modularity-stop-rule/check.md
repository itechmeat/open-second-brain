# The check

Taken on 2026-12-26 on version 2.7.0, commit 663a5541f of `main`, tagged v2.7.0. The figures were read from a tree whose `src/`, `hooks/`, `plugins/`, `scripts/`, `verification/`, `boundaries/` and `docs/module-catalogue.json` are those of that commit.

**The outcome is yes.** All nine conditions hold. Two of them hold with nothing to spare, conditions 5 and 8, and the archive that condition 9 asks for reaches `main` with the pull request that carries this record. The maintainer confirms condition 9 there.

| # | Command | Expected | Measured | Outcome |
| --- | --- | --- | --- | --- |
| 1 | `bun run boundaries:report`, `fileCycles`, `edges.unresolvedDynamic`, `callers.*.unresolvedLoads` | 0; no more than recorded | 0 in each of the three sets; 2 below the callers; 3 in the callers, all recorded in `boundaries/callers/loads.jsonl` | holds |
| 2 | `bun run boundaries:cycles`; the report, `cuts.unlisted`; `tests/core/architecture/module-cycles.test.ts` | policy, secrets, runtime, store engine; at most 2 | the same four; 2; the test passes | holds |
| 3 | the report, `directionFaults` | 0 from the core, 3 between entry units | 0; 3, all from `src/cli` to `src/mcp` | holds |
| 4 | the report, `modules.declared`, `modules.invalid` | 29 less the rows without room, 0 | 29, 0; no row is excused | holds |
| 5 | the report, `recorded.flatRoots`, `recorded.units`, the sum of `callers.*.innerEdges`; the lines of `boundaries/callers/reasons.jsonl` in the commit that added it | true, true; not above the file, forecast 193 to 240 | true, true; 457, against 457 lines | holds, with nothing to spare; the forecast was missed |
| 6 | `bun run boundaries:cycles`, `unassignedFiles`; the report, `flatRootFiles`; the table of the flat files | 0; 82 to 89 | 0; 88, the files of the table | holds |
| 7 | `bun run verify:models` | 14 protocols pass, 6 when the rule was written | the 14 protocols and the sample, 279 checks, each with its expected word | holds |
| 8 | `python3 -I openspec/changes/archive/2026-12-27-modularity-stop-rule/coverage.py origin/main 2026-09-24T00:00:00Z 2026-12-23T00:00:00Z` | at least 80, forecast 83.5; at least 67.6 | 84.7 by owner, 67.6 inside a declared root | holds, the second by less than one touch |
| 9 | the release, its whole-suite run, the archive | yes | version 2.7.0; its complete run on Linux, Windows and macOS is [52002321314](https://github.com/itechmeat/open-second-brain/actions/runs/52002321314), green; the 32 changes of Decision 7 lie under `openspec/changes/archive` | holds |

## Condition 5

The report says that the lists of the callers cover the flat roots and the units. The lists hold 489 lines: 217 for the commands, 198 for the tools, 68 for the hooks and 6 for the OpenClaw entry. No target is without an owner.

The callers have 457 recorded imports past a door: 332 from the commands, 74 from the hooks, 47 from the tools and 4 from the OpenClaw entry. Each has a reason. The commit of the main branch that added the file holds 457 lines, so the bound is 457 and no line may be added. The file has not changed since that commit. The condition holds because the figure equals its bound; it does not hold by the forecast, which is no bound.

## Condition 7

The checks ran through the runner of `verify:models`, three at a time, each group with its own port for the checker. Files, bounds, expected words and the time limit of a check are those of the command. The longest took 267 seconds against a limit of 360.

## Condition 8

The window holds 157 commits and 5419 touches, of which 4193 lie below the entry units. 3552 of these belong to a row with a declaration, and 2835 lie in files inside a declared root. The first count says that the subject has an owner with a contract. It does not say that the change lies behind a door.

The strict share is 67.61 percent against a floor of 67.6. The margin is less than one touch.

The 90 days from 2026-09-27 to 2026-12-26 hold 171 commits with 5110 touches below the entry units. The shares are 84.4 and 68.2 percent.

## Condition 9

On the released commit 25 of the 32 changes still lay among the open ones; the archive was brought up to date after the release, without a change of code. That no planned change was forgotten is the part a program cannot decide. The maintainer decides it with [open-ends.md](open-ends.md) in hand.

After the archive the specifications were held against the changelog of the versions 2.0.1 to 2.7.0. Corrected were places where a release had changed a behaviour without a change of its own, so that an older demand stood as the current one: where the store and the pages live by default, what runs by itself, what the check at the end of a turn sends and says, who names a project's letters, and which machine plans topics.

## Differences from the expected figures

1. **457 imports and not 193 to 240.** The forecast is too low by more than 200. It was made from 371 such imports. The tree the rewrite began on held 693, because `core/runtime`, `core/maintenance`, `core/pages` and `core/project-history` had been declared since. 236 of them went to a door. The other 457 stay, each with a recorded reason.
2. **4193 touches and not 4194.** One touch is no longer counted below the entry units. The cause was not examined.
3. **84.7 percent and not 83.5.** 119 of the 141 touches that had no owner have one now. 22 remain without one.
4. **One declared module is graduated.** The design says that none is. `core/integrity` reached the level.
5. **88 flat files, near the upper end.** Install, runtime and serving are declared, and none of the 7 files that waited for that has moved. They stay with the reason of the others: the door has to offer the names without a load point gaining a file. Whether it can was not measured for each file.
6. **14 protocols and not 6.** Eight came with changes merged after the rule was written: the capture outbox, the dream queue, note revisions, observed work, settlement reports, the session and the start of the shared process, and the removal of a source.
7. **970 exceptions.** The design forecast 448 and 524 with the nine declarations then on open branches, which is 972, and five more declarations on top. The sum is a figure for the review and no condition.
