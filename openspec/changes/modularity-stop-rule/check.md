# The check

Taken on 2026-12-24, version 2.6.4 with the unreleased changes, before the release that condition 9 names. This is a rehearsal: the check of the end is taken again on the released commit.

Conditions 1 to 6 and 8 were measured with the merged `caller-door-gate` in the tree. The models of condition 7 ran before that merge and were not run again: it changed no file under `src/`, `hooks/`, `plugins/` or `verification/`.

**The outcome is no.** Conditions 1 to 8 hold and condition 9 is open. The end is not recorded while that is so.

| # | Command | Expected | Measured | Outcome |
| --- | --- | --- | --- | --- |
| 1 | `bun run boundaries:report`, `fileCycles`, `edges.unresolvedDynamic`, `callers.*.unresolvedLoads` | 0; no more than recorded | 0 in each of the three sets; 2 below the callers; 3 in the callers, all recorded in `boundaries/callers/loads.jsonl` | holds |
| 2 | `bun run boundaries:cycles`; the report, `cuts.unlisted`; `tests/core/architecture/module-cycles.test.ts` | policy, secrets, runtime, store engine; at most 2 | the same four; 2; the test passes | holds |
| 3 | the report, `directionFaults` | 0 from the core, 3 between entry units | 0; 3, all from `src/cli` to `src/mcp` | holds |
| 4 | the report, `modules.declared`, `modules.invalid` | 29 less the rows without room, 0 | 29, 0; no row is excused | holds |
| 5 | the report, `recorded.flatRoots`, `recorded.units`, the sum of `callers.*.innerEdges`; the lines of `boundaries/callers/reasons.jsonl` in the commit that added it | true, true; not above the file, forecast 193 to 240 | true, true; 457, against 457 lines | holds, with nothing to spare; the forecast was missed |
| 6 | `bun run boundaries:cycles`, `unassignedFiles`; the report, `flatRootFiles`; the table of the flat files | 0; 82 to 89 | 0; 89, the files of the table | holds |
| 7 | `bun run verify:models` | 6 protocols pass | the 6 protocols and the sample, 160 checks, each with its expected word | holds |
| 8 | `python3 -I openspec/changes/modularity-stop-rule/coverage.py origin/main 2026-09-24T00:00:00Z 2026-12-23T00:00:00Z` | at least 80, forecast 83.5; at least 67.6 | 84.8 by owner, 67.6 inside a declared root | holds |
| 9 | the release, its whole-suite run, the archive | yes | no release; the whole suite ran before `caller-door-gate` was merged, 48871 tests passed, 75 skipped, none failed, and not since; every change of the plan is archived | open |

## Condition 5

The report says that the lists of the callers cover the flat roots and the units. The second became true with `caller-door-gate`. The lists hold 491 lines: 218 for the commands, 198 for the tools, 69 for the hooks and 6 for the OpenClaw entry. No target is without an owner.

The callers have 457 recorded imports past a door: 332 from the commands, 74 from the hooks, 47 from the tools and 4 from the OpenClaw entry. Each has a reason. The commit of the main branch that added the file holds 457 lines, so the bound is 457 and no line may be added. The file has not changed since that commit. The condition holds because the figure equals its bound; it does not hold by the forecast, which is no bound.

## Condition 8

The window holds 157 commits and 5419 touches, of which 4193 lie below the entry units. 3556 of these belong to a row with a declaration, and 2835 lie in files inside a declared root. The first count says that the subject has an owner with a contract. It does not say that the change lies behind a door.

The strict share is 67.61 percent against a floor of 67.6. The margin is less than one touch. A file that leaves a declared root before the check can end it.

The 90 days from 2026-09-25 to 2026-12-24 hold 159 commits with 4470 touches below the entry units. The shares are 84.7 and 67.8 percent.

## Differences from the expected figures

1. **457 imports and not 193 to 240.** The forecast is too low by more than 200. It was made from 371 such imports. The tree the rewrite began on held 693, because `core/runtime`, `core/maintenance`, `core/pages` and `core/project-history` had been declared since. 236 of them went to a door. The other 457 stay, each with a recorded reason.
2. **4193 touches and not 4194.** One touch is no longer counted below the entry units. The cause was not examined.
3. **84.8 percent and not 83.5.** 120 of the 141 touches that had no owner have one now. 21 remain without one.
4. **One declared module is graduated.** The design says that none is. `core/integrity` reached the level.
5. **89 flat files, the upper end.** Install, runtime and serving are declared, and none of the 7 files that waited for that has moved. They stay with the reason of the others: the door has to offer the names without a load point gaining a file. Whether it can was not measured for each file.
