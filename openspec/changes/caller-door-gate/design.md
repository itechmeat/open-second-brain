# Design

Marks: M measured on the tree of this proposal, F forecast from the import graphs of this tree and the open door branches put together, never built. The callers, the targets, the lists and the report are those of `caller-report-and-flat-gate`.

## Where the callers stand

Distinct pairs of an importing file and the file its import names, under `src/core` (M):

| Caller | Door | Inner file of a declared module | File in an undeclared unit | Flat root file | Shim |
| --- | --- | --- | --- | --- | --- |
| `src/cli` | 215 | 74 | 760 | 340 | 23 |
| `src/mcp` | 126 | 78 | 599 | 318 | 7 |
| `src/openclaw` | 0 | 2 | 4 | 7 | 0 |
| `hooks` | 28 | 28 | 181 | 65 | 1 |

After the open door branches (F):

| Caller | Door | Inner | Undeclared | Flat | Shim |
| --- | --- | --- | --- | --- | --- |
| `src/cli` | 320 | 197 | 532 | 347 | 22 |
| `src/mcp` | 261 | 124 | 408 | 319 | 7 |
| `src/openclaw` | 0 | 2 | 4 | 7 | 0 |
| `hooks` | 46 | 48 | 149 | 67 | 1 |

What the lists would hold then, counted by declaration (F): `cli` 71 flat files and 210 of units, `mcp` 67 and 159, `openclaw` 7 and 4, `hooks` 23 and 68. Together these are 380 different files. The three `require` of the hooks are not in the forecast.

Inner edges rise because a declaration turns an undeclared target into an inner one. From then on each such edge is recorded by itself and no new one is accepted.

## Decision 1. Where the step ends

"Only doors" is not reached here. By the file the import names, the callers reach 371 undeclared files (F):

| Kind | Files | What ends it |
| --- | --- | --- |
| Units of ten rows for which no change exists: `core/delivery` 35, `core/audit` 33, `core/sources` 28, `core/commitments` 18, `core/brain/temporal` 17, `core/surface` 14, `core/repairs` 9, `core/snapshots` 4, `core/egress` 1 and the graph unit 1 | 160 | A declaration of the row, judged at the end of the whole work |
| Units with an open change: `core/runtime`, `core/pages`, `core/project-history`, `core/maintenance`, `core/store-migration` | 64 | That change |
| Flat files that stay | 60 | The table of the change before this one |
| Units outside the root of a declared row: `core/store`, session and text units | 47 | The door of the row takes the unit |
| Flat files that `settled-file-move` moves | 32 | They follow their move |
| Forwarders and one other file | 8 | `forwarder-removal` |

The step is finished with the gate and with lists that only shrink.

## Decision 2. The second scope

`boundaries/recorded.txt` gets the line `callers units`. The update that writes it adds the undeclared targets in units to the four lists. This is a recording moment of its own, for this scope alone: a new flat target stays refused during it.

## Decision 3. A line follows names, not a path

The gate has a rule for moved baseline entries: without a plan, any path that is new may follow any path that is gone. For a baseline edge the importing file holds the other end. A list line has no other end, so that rule would let one deleted file pay for any new one. CI gives the gate no plan. A rule by the same file name is no help either, since `index.ts`, `types.ts` and `constants.ts` exist many times, and a rule by owner would let any new file of a row in.

So a target the base list lacks is accepted when all of this holds:

1. Its path did not exist in the base.
2. Each name the caller takes from it was declared, in the base, by a file on the list of that caller.
3. That file is gone now, or it no longer declares the name.

| Case | Result |
| --- | --- |
| A file moves, with or without a plan, also under another file name | accepted |
| A file moves and leaves a shim | accepted; the shim forwards and declares nothing |
| A file is cut, and the new one lies in any undeclared unit | accepted |
| Two listed files are joined in a new one | accepted |
| A listed file is deleted and an unrelated one added | refused |
| The new file offers a name the old one never declared, and the caller takes it | refused |
| The old file only forwarded the name | not a case: the declaring file was on the list |
| A name is renamed in the same change | refused; rename in another change |
| A name moves into a file that existed in the base and is not on the list | refused; it would open the rest of that file |

An import of the whole new file is accepted only when every name the file declares meets 2 and 3. The same holds for an `await import` that is not taken apart and for a `require`.

The unit of the new file does not count. The repository itself cuts `brain/manifest.ts`, a flat file owned by the notes, into `core/snapshots`. L4 forbids a new flat file, and a condition on the owner would refuse that cut too.

**What stays possible.** A name can be moved and given another body in one change. And a new file that has a line may be used for all its names from then on, as any listed file. Both are visible in the diff of the change and in no figure.

## Decision 4. A declaration records only old imports

When a module is declared, the baseline records the imports of its inner files. For a caller, each such entry is accepted only when the same caller file took the same names in the base, from a file on its list. The names again decide, so a cut, a move and a former shim inside the declaring change are covered. Every other new inner import of a caller has to go to the door.

This compares edges and not only targets. A command that did not use the module before cannot start to reach inside in the change that declares it. A caller file that is itself new or renamed in the declaring change counts as new. Such a move goes into a change of its own.

## Decision 5. What a revert may do

| Reverted | Result |
| --- | --- |
| A declaration | accepted: a line is allowed when the base held an entry under D1 or R4 of the same caller for that file |
| A move or a cut | accepted by Decision 3, since the names go back to a path the base lacks |
| This change | accepted: the old gate comes back with it |
| A change that took the last import of a file, or moved callers to a door | refused |

The last row is so for D1 today. No way around it is built, since it would be one for new imports too. The repair keeps the callers at the door and reverts what lies behind it. If that is not possible, the maintainer decides about the red check by hand.

## Decision 6. The texts of the base

Decisions 3 and 4 need source texts of the base, and the gate reads only the files under `boundaries/` there today. It reads more only when a line or an entry would otherwise be refused: the listed files of that caller that changed or are gone, and for Decision 4 the caller files concerned. They are read in one call to git. CI has the first parent at hand. A text that cannot be read or parsed gives a finding, never an acceptance.

## Decision 7. Why the callers are not declared as modules

M2 offers a mechanism that looks fit: declare `cli` and `mcp`, and let `exceptions` hold the undeclared files. It is not used:

1. A declared unit may keep no edge to an inner file and none to a shim. `cli` has 197 and 22 (F), `mcp` 124 and 7.
2. `cli` imports `mcp` at three places, and Y1 lets no composition unit import another.
3. M2 asks that a later declaration resolves every exception that names one of its files in the same change. A declaration of the whole of `core/runtime` would then convert 335 edges of `cli` and `mcp` (F) in one pull request.
4. `hooks` lies outside `src` and cannot be declared.

## Decision 8. The order

The open door branches come first: each adds targets in units that the lists would lack. Then this change. The series that removes the forwarding files can come before or after it. In the preview of the rewrite no caller statement of its scope gets a new target (M). The cuts and moves of that series pass by Decision 3.

One case is known that does not pass: a name that moves into an existing file no list holds. `forwarder-removal` moves `FOLD_RECORD_KINDS` that way. No caller takes that name (M).

A door branch that is still open when this change merges meets the rule like any other work.

## Decision 9. The selection of tests

The selector treats the files of the baseline as metadata and any other file under `boundaries/` as data that runs the whole suite. The files under `boundaries/callers/` that the gate defines become metadata by exact path, and `SELECTOR_VERSION` rises by one from the value on `main` at that time. An open branch raises it too.

## Alternatives

- **The existing rule for moved entries.** Refused in Decision 3.
- **A plan in the change folder.** Moves would pass, cuts would not, and CI would have to find the right file among all plans.
- **An entry per edge.** It refuses each new command.

## Risks

- The lists conflict when two pull requests remove neighbouring lines. The conflict is resolved like that of the baseline: keep the lines of both sides and run the update.
- The names rule can refuse an honest change that moves and renames at once. The finding says which name has no origin.
