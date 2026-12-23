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

## The host values of the doctor

| Guard | Test | Behaviour disabled | Failed assertion |
| --- | --- | --- | --- |
| A pass refuses a record that lacks a member | `doctor/diagnostic-host.test.ts` | the check at the start of `runDoctor` removed | the pass throws `MissingOperationError` with the name of the member |
| A repair refuses before the pass inside it | the same | the check at the start of `applyRepair` removed | the refusal names `applyRepair` |
| The rerank check reads the environment of its pass | `doctor/rerank-health-check.test.ts` | the environment of the process read again | the finding names the provider of the given environment |
| The check of the dream queue reads the environment of its pass | `dream-agent/doctor-status.test.ts` | the environment of the process read again | `dream-agent-unset` is reported for an environment without the command |
| The states of a lessons block use the reader of the caller | `doctor/lessons-block-check.test.ts` | the host value not handed on | the state of the block is `current` |
| The check of tracked files uses the git reader of the caller | `doctor/git-tracked-state-check.test.ts` | the host value not handed on | one error for a committed store |

Each run was made in a disposable copy, and the file was restored after it.

## The door and the promises of the doctor

Done the same way, each behaviour alone.

| Promise or guard | Test | Behaviour disabled | Failed assertion |
| --- | --- | --- | --- |
| 1, a pass writes nothing | `doctor-promises.test.ts`, `doctor-store-migration.test.ts` | the pass that records no shard as seen | a file of seen shards appears |
| 2, a failure is not read as health | `doctor-promises.test.ts` | a partition that lost its identity, reported as a warning | the error is missing |
| 3, each finding names what to do next | `doctor-promises.test.ts` | the next command or reason of one finding | the finding has neither |
| 4, only the approved targets | the same | the approved targets of the repair | a target that was not approved is changed |
| 4, a repair follows no link | the same | the check for a link alone | none, the check of the kind refuses behind it |
| 4, the same | the same | the checks for a link, the kind and the border of the vault together | the target was changed through the link |
| 5, private records below local reach | the same | the reach given to the store | the gap in the private partition is found |
| 5, the same for a repair | the same | the filter of the repair by reach | the private target is among the applied ones |
| A pass refuses first | the same, `doctor/missing-operation.test.ts` | the check at the start of `runDoctor` | the promise and two rows of the table |
| A pass knows every member it calls | `doctor/missing-operation.test.ts` | one member taken off the list | the rows of the pass, the plan and the repair |
| Each other entry refuses first | `doctor/missing-operation.test.ts` | the check of `applyRepair`, of its work members, of `planRepair`, `computeSemanticHealth`, `collectDriftedSlugs`, `applyRemediation`, the alias verdicts and `recordThesis`, one at a time | the row of that entry |
| A catch does not hide the refusal | `search-refusals.test.ts` | the rethrow in one catch | the census of the catches |
| The host record is asked for every member | `doctor/diagnostic-host.test.ts` | the check of the host record | nothing is refused |
| A repair knows the code of every fixer first | `brain.diagnostics.test.ts`, `doctor/missing-operation.test.ts` | the check of the codes at the start of `applyRepair` | the refusal is missing |
| A lock whose target the caller cannot name is refused | `remediation.test.ts` | the rethrow in the catch around the lock | the lock counts as held |
| A constant of another shape is refused as a missing one | `doctor/missing-operation.test.ts` | the check of the shape, for the site of the sessions and for the states of a signal | a `TypeError` in place of the refusal |
| The door holds no code | `doctor-door.test.ts`, `doctor-loads.test.ts` | a value exported by the door | the list of exports, the load of the door |
| A group holds the bindings of their files | `doctor-door.test.ts` | one member replaced by a wrapper | the identity of the member |
| Its own configuration for each vault | `doctor-two-vaults.test.ts` | the configuration of the caller, replaced by the one of the process | the answer names the other store |
| `brain trigger list` does not open the doctor | `cli/notes-caller-routes.test.ts` | the opening moved before the branch | the pinned load |
| `brain vitals` does not load the pass | the same, `doctor-loads.test.ts` | the group of the reasons replaced by the one of the pass | the pinned load, the files of the group |
| The group `semantic` does not load the pass | `doctor-loads.test.ts` | an import of the pass in that group | the list of its imports |
| The census of durable writes follows the door | `mcp/lane-private-partition-reach-census.test.ts` | the doctor left off its list of doors | the count of writes without a handler above them |

## The corrections of the base in the new structure

The base gained corrections of what the checks read, count and keep while this change was made. Each was switched off alone in a disposable copy.

| Correction | Test | Failed assertion |
| --- | --- | --- |
| The budget, the storage reading and the token row are withheld below local reach | `active-budget-pressure.test.ts`, `doctor-storage-capacity.test.ts`, `mcp-token-agent-check.test.ts` | the figure or the names are in the answer |
| Broken links, the inbox count, the sessions without a name, duplicate ids, payloads and people count readable records only | `doctor-aggregates-reach.test.ts`, `doctor-private-claimants-reach.test.ts`, `doctor-payload-reach.test.ts` | the remote answers with and without the private record differ |
| The status and the scan of the triggers count what the caller may read | `log-event-reach.test.ts`, `claim-quotes-reach.test.ts` | the same |
| The pass, the repair, the semantic report and the remediation run under the given configuration | `doctor/given-configuration.test.ts`, `doctor-two-vaults.test.ts` | the answer names the other brain |
| The protection of a brain asks the given configuration | `given-configuration.test.ts` | the vault is called not set up |
| A repair, its preview and every count drop the advice and keep no report of the day | `doctor-repair-preview-writes-nothing.test.ts`, one row for each command and tool | the report lies in the state folder |
| An empty preview approves nothing | `doctor-repair-empty-preview.test.ts` | the later finding is repaired |
| A damaged store is named | `doctor-damaged-store.test.ts` | the finding is missing |
| A damaged clock is named | `doctor-store-migration.test.ts` | the finding is missing |
| A thesis keeps the fields a person added | `rewrite-keeps-held-fields.test.ts` | the field is gone |
| The settings are looked at once for each handle | `repeated-looks.test.ts` | the number of looks |
| `strict` with an application is refused by the tool | `doctor-repair-consent.test.ts` | the repair ran |

The configuration path that the budget check hands on has no test of its own: the pass already runs under that configuration, so nothing changes without it.

## A case that did not hold

G7 with a planned folder `Brain/shared-folder` that holds `page.md` (mode 644), replaced after the plan by a link to the folder `notes` of the same vault, which holds a `page.md` of mode 644 too. On the first base the step for `Brain/shared-folder/page.md` was applied, and `notes/page.md` had mode 600 afterwards. The merged correction of the state files looks at every part of the path right before the change, and the test asks for this entry in both cases now.

## Catches

`src/core/upkeep` has 94 catch blocks. 26 of them stand around a call that uses a member a caller supplies; each throws `MissingOperationError` again before anything else. The other 68 were read one by one: they stand around file, lock, parse, store or provider calls that use no such member, or throw every error again. The census in `search-refusals.test.ts` names every file with such a catch and fails for a new one.

`src/core/brain/doctor` has 103 catch blocks in 44 files. 40 of them throw `MissingOperationError` again before anything else, and the census counts them for each file. The other 63 were read one by one: they stand around no operation a caller supplies, or around one that the start of the pass has already checked.

## Same answers

Three temporary brains were written once by the code of the base: a vault without a store, a vault with a store, and a machine that switched to a store another machine wrote. Over a copy of each, the base and the head ran `brain doctor`, `brain health`, `brain hygiene scan` and `brain maintenance status` with `--json`, and the tools `brain_doctor`, `brain_health` and `brain_hygiene` at local and at remote reach. Times, durations and artifact identifiers were replaced by fixed words before the comparison, because each run makes new ones. No compared answer differed. The run was recorded as 15 comparisons, without a note of how the answers were grouped.

For the doctor, 29 commands and tool calls ran on the base and on the head over a copy of each brain, 87 comparisons: the doctor with and without a repair, a preview and an application of each, the remediation, health, status, the triggers, the vitals, the summary, the explorer, and the tools for the doctor, health, status and the briefs at both reaches. The answer, the pages and the store were compared. The only difference is the random vault handle that the operator brief and the daily brief make anew in each run. `brain explorer` serves until it is stopped and was ended by the same time limit on both sides, so its start is compared and its pages are not. One damaged rule page stops a remediation on both sides, so the remediation, health and the explorer ran again on two brains without that page, and nothing differed.

After the corrections were joined the comparison was repeated: 15 commands and 8 tools at both reaches over a vault, a vault with a store and a switched machine, 93 runs on each side with the same clock and the same paths. The exit code, both outputs, the vault and the store were compared. 87 are byte-identical. The other six are the operator view of the brief, which differs in the name of the vault alone; each installation draws the key of that name at random.
