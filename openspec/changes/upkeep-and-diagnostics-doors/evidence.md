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
| G8 | `remediation.test.ts`, a rule that is not confirmed keeps its stamp | the check of the status | the rule is among the applied ones |
| G12 | `freeze-write-lane.test.ts`, ten writing entries | the freeze in the write guard | `toBeInstanceOf` or `toThrow`: no refusal, in all ten |
| G13 | `doctor-store-migration.test.ts`, a pass changes no byte | the pass that records no shard as seen | a file of seen shards appears in the state folder |
| Payload inside a payload | `payload-registry.test.ts`, a payload only another payload names is kept | the references inside a payload | two files removed instead of none; before this test was added, no test failed |
| Recovery point first | `payload-registry.test.ts`, removal behind a snapshot | the recovery point | the snapshot is missing |
| Switch of the custom commands | `custom-tasks.test.ts`, with the switch off nothing resolves to run | the return for a switch that is off | the list of commands is not empty |

## A case that does not hold

G7 with a planned folder `Brain/shared-folder` that holds `page.md` (mode 644), replaced after the plan by a link to the folder `notes` of the same vault, which holds a `page.md` of mode 644 too. The step for `Brain/shared-folder` is skipped. The step for `Brain/shared-folder/page.md` is applied, and `notes/page.md` has mode 600 afterwards. With the same link to a folder outside the vault nothing changes.
