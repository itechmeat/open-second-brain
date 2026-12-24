# Design

The figures are measured on the tree this change was written on, with `bun run boundaries:report -- --json` and, for the owners, with the module catalogue. The callers, the targets, the lists and the report are those of `caller-report-and-flat-gate`.

## Where the callers stand

Distinct pairs of an importing file and the file that declares the name, under `src/core`:

| Caller | Door | Inner file of a declared module | File in an undeclared unit | Flat root file | Shim |
| --- | --- | --- | --- | --- | --- |
| `src/cli` | 474 | 332 | 326 | 290 | 0 |
| `src/mcp` | 430 | 47 | 337 | 213 | 0 |
| `src/openclaw` | 1 | 4 | 1 | 5 | 0 |
| `hooks` | 88 | 74 | 95 | 59 | 0 |
| `plugins` | 0 | 0 | 0 | 0 | 0 |

What the lists hold, in files:

| Caller | Flat files, listed before | Files of units, added here |
| --- | --- | --- |
| `cli` | 43 | 175 |
| `mcp` | 42 | 156 |
| `openclaw` | 5 | 1 |
| `hooks` | 19 | 50 |

Together these are 307 different files, 58 of them in the flat roots. Every one has an owner in the catalogue: `withoutOwner` is zero for each caller.

Inner edges rise with each declaration, because it turns an undeclared target into an inner one. From then on each such edge is recorded by itself and no new one is accepted.

## What was there already

1. The 457 inner edges of the callers are entries of the baseline under D1, and a new one is refused in every change but one: the change that declares the module records what it finds. Decision 4 closes that.
2. `boundaries/callers/reasons.jsonl` gives each of the 457 a reason. This change neither reads nor alters it.
3. The report had the key `recorded.units`, always false, and counted the undeclared targets of units without judging them.
4. No shim is left in the tree, so the rules on shims below are for later ones.

Missing were the scope of the units, successors by names, the rule for declarations, the way back of a declaration, and the lists as metadata of the selection of tests.

## Decision 1. Where the step ends

"Only doors" is not reached here. The callers take names of 307 undeclared files:

| Kind | Files | What ends it |
| --- | --- | --- |
| Units of eleven rows without a declaration: `core/audit` 40, `core/delivery` 35, `core/sources` 35, `core/brain/temporal` 24, `core/commitments` 19, `core/surface` 14, `core/repairs` 14, `core/answers` 11, `core/snapshots` 5, `core/egress` 2 and `core/graph` 1 | 200 | A declaration of the row, judged at the end of the whole work |
| Flat files that stay | 58 | The table of the change before this one |
| Units outside the root of a declared row: `core/store-engine` 44, `core/brain/sessions` 3, `core/text` 2 | 49 | The door of the row takes the unit |

The step is finished with the gate and with lists that only shrink.

## Decision 2. The second scope

`boundaries/recorded.txt` gets the line `callers units`. The update that writes it adds the undeclared targets in units to the four lists. This is a recording moment of its own, for this scope alone: a new flat target stays refused during it. The gate demands the line, so a tree without it fails, and the line never leaves once a base holds it.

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

An import of the whole new file is accepted only when every name the file declares meets 2 and 3. The same holds for an `await import` that is not taken apart and for a `require`. A new file that declares no name and is taken whole, for what it does when it loads or because it only forwards, is refused: nothing shows where it comes from. Before such a file moves, a change of its own exports a name from it; the import may stay one of the whole file. A file that forwards a name of a door counts as the file that declares it, since the lists count it so.

The unit of the new file does not count. L4 forbids a new flat file, so a cut of a flat file lands in a unit, and a condition on the owner would refuse a cut whose new file belongs to another row.

**What stays possible.** A name can be moved and given another body in one change. A new file that has a line may be used for all its names from then on, as any listed file. One name that is gone can account for the same name in several new files. The name `default` says nothing of its subject. All of it is visible in the diff of the change and in no figure.

## Decision 4. A declaration records only old imports

When a module is declared, the baseline records the imports of its inner files. For a caller, such an entry is accepted when one of these holds:

1. The caller file has the same bytes as in the base, so it imports what it did.
2. The edge inherits an entry of the base by B1.
3. The same caller file took the same names in the base from a file on its list, and that file is the same one, is gone, or no longer declares the name.

The names again decide, so a cut, a move and a former shim inside the declaring change are covered. The end of 3 is the condition of Decision 3: without it an old import could be exchanged for a new file of the same names beside the old one. Every other new inner import of a caller has to go to the door.

This compares edges and not only targets. A command that did not use the module before cannot start to reach inside in the change that declares it. A caller file that is itself new or renamed in the declaring change counts as new. Such a move goes into a change of its own. The rule applies with a base that holds the line `callers units`, since the lists of an older base do not hold the files of units.

Entries under R4, recorded when a shim is created, are not judged by this rule.

## Decision 5. What a revert may do

| Reverted | Result |
| --- | --- |
| A declaration | accepted: a line is allowed when the base held an entry under D1 or R4 of the same caller for that file, or when the same caller files took the same names in the base, read as if the module had not been declared |
| A move or a cut | accepted by Decision 3, since the names go back to a path the base lacks |
| This change | accepted: the old gate comes back with it |
| A change that took the last import of a file, or moved callers to a door | refused |

The last row is so for D1 today. No way around it is built, since it would be one for new imports too. The repair keeps the callers at the door and reverts what lies behind it. If that is not possible, the maintainer decides about the red check by hand.

The entry alone is not enough. A caller that reaches a module through its door leaves no entry in the base, and without the declaration the same import names the inner files again: in a trial, the revert of a declaration without this rule gave a finding for each such caller. So the names the same caller files took in the base count too, followed as if the base had not declared the module, also to a file of another unit the module forwards. A file the declaring change moved into the module returns the same way.

Three limits keep this from being a way for new imports. A file the base held is accounted for only by names taken from that same file: a name that moves into an existing unlisted file is refused here as in Decision 3, since it would open the rest of that file. A file without a name accounts only for itself. And a change that also declares a module takes no declaration back: a module that gets another path is a move, and its callers stay at the door. A revert that declares one module and takes back another is therefore split. One case stays open: a module that is dissolved into one that is already declared counts as taken back, so a name its callers took may follow into a new file. The diff shows it.

This table speaks of the lists. L4 lets no file return to a flat root, and M1 lets no module lose its declaration while another one allows it.

## Decision 6. The texts of the base

Decisions 3 and 4 need source texts of the base, and the gate reads only the files under `boundaries/` there otherwise. It reads more only when a line or an entry would be refused: the listed files of that caller that changed or are gone, and for Decision 4 the caller files concerned. Whether a file changed is told by the object id in the listing of the base, without its text. The files are read in one call to git; a further call follows only when a name is forwarded by a file not read yet. CI has the first parent at hand. A text that cannot be read or parsed gives a finding, never an acceptance.

## Decision 7. Why the callers are not declared as modules

M2 offers a mechanism that looks fit: declare `cli` and `mcp`, and let `exceptions` hold the undeclared files. It is not used:

1. A declared unit may keep no edge to an inner file. `cli` has 332, `mcp` 47.
2. `cli` imports `mcp`, and Y1 lets no composition unit import another.
3. M2 asks that a later declaration resolves every exception that names one of its files in the same change. The declaration of one row would convert every edge of `cli` and `mcp` to it in one pull request.
4. `hooks` lies outside `src` and cannot be declared.

## Decision 8. The order

The declarations, the cuts, the removal of the forwarding files and the rewrite of the imports came first, and the lists are recorded on the tree that holds them. A change that is still open when this one merges meets the rule like any other work: it takes what is new from a door, or follows a cut by Decision 3.

## Decision 9. The selection of tests

The selector treats the files of the baseline as metadata and any other file under `boundaries/` as data that runs the whole suite. The files under `boundaries/callers/` that the gate defines (`<caller>.txt`, `loads.jsonl` and `reasons.jsonl`) become metadata by exact path, and `SELECTOR_VERSION` rises by one.

## Alternatives

- **The existing rule for moved entries.** Refused in Decision 3.
- **A plan in the change folder.** Moves would pass, cuts would not, and CI would have to find the right file among all plans.
- **An entry per edge.** It refuses each new command.

## Risks

- The lists conflict when two pull requests remove neighbouring lines. The conflict is resolved like that of the baseline: keep the lines of both sides and run the update.
- The names rule can refuse an honest change that moves and renames at once. The finding says which name has no origin.
