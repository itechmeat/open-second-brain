# Evidence

## Tests of held promises

Each guard was removed alone in a disposable copy of the tree, the named file was run with `bun test --isolate <file>`, and the source was restored from its saved text. The unchanged copy passed every one of these files before the first removal. "None" means that no assertion failed; the second guard behind it is then removed as well.

| Row | Test | Behaviour disabled | Failed assertion |
| --- | --- | --- | --- |
| G1 | `lease-gate.test.ts`, no lease and no lease file while a migration holds the gate | the migration gate in the opening of the lease database | `toThrow`: nothing was thrown |
| G2 | `payload-registry.test.ts`, a payload a page names after the plan is kept | the second scan under the lock | the list of removed files is not empty |
| G3 | `payload-registry.test.ts`, the collection on a vault with another identity | the identity check of the collection | none, the recovery point refuses as well |
| G3 | the same | that check and the one of the recovery point | `toThrow`: nothing was thrown |
| G3 | `relink-anchors.test.ts`, the relinking on a vault with another identity | the identity check of the relinking | `toThrow`: nothing was thrown |
| G4 | `doctor-repair-store-only.test.ts`, a shard lost between the plan and the write | the check of the gap just before the write | none, the check for one same read refuses as well |
| G4 | the same | both checks | the repair is among the applied ones |
| G5 | `doctor-repair-store-only.test.ts`, a rule another machine changes meanwhile | the check for one same read | the repair is among the applied ones |
| G6 | `health-repair-reach.test.ts`, a plan approved at local reach | the filter of the fixes | none, the findings are filtered before the plan |
| G6 | the same | the filter of the findings | none in this test, the fixes are filtered; three other tests of the file fail |
| G6 | the same | both filters | the private target is among the applied ones |
| G7 | `remediation.test.ts`, a link in place of a planned entry | the check for a link | none, a link is neither a folder nor a file |
| G7 | the same, target in the vault | that check and the one of the kind | the target was changed through the link: it can no longer be opened |
| G7 | the same, target outside the vault | the check of the vault's border | the mode of the file outside changed |
| G7 | the same, an entry below the replaced folder, target in the vault | the look at every part of the path | the mode of the page in `notes` changed |
| G8 | `remediation.test.ts`, a rule that is not confirmed keeps its stamp | the check of the status | the rule is among the applied ones |
| G12 | `freeze-write-lane.test.ts`, ten writing entries | the freeze in the write guard | `toBeInstanceOf` or `toThrow`: no refusal, in all ten |
| G13 | `doctor-store-migration.test.ts`, a pass changes no byte | the pass that records no shard as seen | a file of seen shards appears in the state folder |
| Payload inside a payload | `payload-registry.test.ts`, a payload only another payload names is kept | the references inside a payload | two files removed instead of none; before this test was added, no test failed |
| Recovery point first | `payload-registry.test.ts`, removal behind a snapshot | the recovery point | the snapshot is missing |
| Switch of the custom commands | `custom-tasks.test.ts`, with the switch off nothing resolves to run | the return for a switch that is off | the list of commands is not empty |

## The door and the promises of upkeep

Done the same way, each behaviour alone.

| Promise or guard | Test | Behaviour disabled | Failed assertion |
| --- | --- | --- | --- |
| 1, a finding only a person may decide is not routed | `upkeep-promises.test.ts` | the exclusion in the plan | the review finding is among the planned actions |
| 2, exactly the planned actions | the same | the return of a dry run | the dry run wrote |
| 3, one lane for each vault | the same | the lease, for a forced run | the second lane ran |
| 4, a fresh measurement before a capacity decision | the same | the skip of the capacity gate | the lane ran its tasks |
| 5, an unread place keeps every payload | the same | the hold of the collection for an unread place | the payload was removed |
| 6, a command gets no credential | the same | the filter of the names of secrets | the command saw the key |
| 7, a missing operation is refused first | the same, `upkeep-missing-operation.test.ts` | the check at the entry of the scan | one refusal in the promise test and eleven in the table |
| A catch does not hide the refusal | `search-refusals.test.ts` | the rethrow in one catch of the scan | the census of the catches |
| A lane without a runner starts nothing | `upkeep-missing-operation.test.ts` | the runner in the list of required members | the table row and the test of the order |
| Each run of the clusters task has its own recovery point | `lane-tasks.test.ts` | the gate built in the run, replaced by one gate for the lane | one point after two runs instead of two |
| A payload the vault of the environment names is kept on a machine that keeps its memory in the store | `payload-gc-references.test.ts` | that vault as a source of references | the payload was removed |
| The reader of the other places is required by name | `upkeep-missing-operation.test.ts` | `outsideReferences` in the list of required members | the two rows of the payload entries |
| Below local reach no payload is called unreferenced | `payload-gc-references.test.ts` | the empty list below local reach in the check of the doctor | the findings hold `payload-orphan` |
| Its own configuration for each vault | `upkeep-two-vaults.test.ts` | the configuration given to the watchdog, replaced by the one of the process | the state of the index is the one of the other vault |
| The hygiene hook composes its operations | `tests/hooks/hygiene-digest.test.ts` | the composition | eight tests, the run with a finding first |
| The hook names a missing operation | the same | the line on standard error | standard error is empty |
| A group holds the bindings of their files | `upkeep-door.test.ts` | one member replaced by a wrapper | the identity of the member |
| Nothing is written on a frozen vault | `freeze-write-lane.test.ts`, `upkeep-promises.test.ts` | the refusal of the freeze gate | no refusal |

## A case that did not hold

G7 with a planned folder `Brain/shared-folder` that holds `page.md` (mode 644), replaced after the plan by a link to the folder `notes` of the same vault, which holds a `page.md` of mode 644 too. On the first base the step for `Brain/shared-folder/page.md` was applied, and `notes/page.md` had mode 600 afterwards. The merged correction of the state files looks at every part of the path right before the change, and the test asks for this entry in both cases now.

## Catches

`src/core/upkeep` has 94 catch blocks. 26 of them stand around a call that uses a member a caller supplies; each throws `MissingOperationError` again before anything else. The other 68 were read one by one: they stand around file, lock, parse, store or provider calls that use no such member, or throw every error again. The census in `search-refusals.test.ts` names every file with such a catch and fails for a new one.

## Same answers

Three temporary brains were written once by the code of the base: a vault without a store, a vault with a store, and a machine that switched to a store another machine wrote. Over a copy of each, the base and the head ran `brain doctor`, `brain health`, `brain hygiene scan` and `brain maintenance status` with `--json`, and the tools `brain_doctor`, `brain_health` and `brain_hygiene` at local and at remote reach. Times, durations and artifact identifiers were replaced by fixed words before the comparison, because each run makes new ones. No compared answer differed. The run was recorded as 15 comparisons, without a note of how the answers were grouped.
