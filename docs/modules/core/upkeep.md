# Module `core/upkeep`

The domain module of Open Second Brain that keeps a brain in order: the hygiene scan, its plan and the application of the plan, the maintenance lane with its lease, journal and load gates, the built-in and the configured tasks of the lane, page lint and the merge of duplicate pages, the storage report and the admission of imports, the collection of unused payloads, the recovery of failed deliveries, the vitals and the watchdog. It is used through its door, `src/core/upkeep/index.ts`. The door exports `openUpkeep()` and the types; every operation is a member of one of the 21 groups of the upkeep handle, loaded with its own files at the point of use, and the groups with their members are listed in `tests/helpers/upkeep-groups.ts`, to which `tests/contract/upkeep-door.test.ts` and `tests/contract/upkeep-loads.test.ts` hold the opener. The promises below are tested through that door in `tests/contract/upkeep-promises.test.ts` and, for two vaults in one process, in `tests/contract/upkeep-two-vaults.test.ts`.

A caller supplies the vault root, the path of the configuration file, the platform folders, the observation instant and the operations of the policy, rules, claims, notes, topics, search and decision modules an operation reads; the parameters of each operation name the ports it takes, and the door exports the ones the commands and tools name. The recovery point before a removal, the resolution of a conflict, the embedding call of the index task and the runner of configured commands come from the caller as well. An operation refuses a value without a member it reads with an error that names the member, before it reads or writes anything (`tests/core/brain/upkeep-missing-operation.test.ts`), and no failure of a detector, a task or a page is collected in place of that refusal.

The module starts no process. The commands an install configures run in `src/core/runtime/custom-task-host.ts`, which satisfies the port of the runner this door declares and imports nothing of the module. The names of the lint kinds, the finding codes and the refusals of a full disk that help texts, hooks and tool errors read are declared by `core/paths`, and no name a kernel door declares is an export of this door or a member of a group.

## State

On disk the module keeps the lease database and the journal of the lane, the baseline of health, the storage samples and the audit rows of an applied hygiene plan. A pass may also bring the bookkeeping of the machine's state folder up to date, such as the store pointer and the marker of a switched machine; the vault and the store stay byte identical by it. Payloads, dead letters, rules, claims and pages are kept by the modules that own them and are changed through their operations. The module holds no value between calls.

## Promises

1. A hygiene scan is read-only and repeatable, and a plan routes no finding that only a person may decide.
2. An apply runs exactly the planned actions; a dry run writes nothing; a page an action takes away is kept whole in the archive, and any other removal waits for a recovery point.
3. One lane runs per vault. Force passes the time window and the load gates, never the lease; while a store is migrated no lease is given, and a frozen vault gets no content write.
4. A capacity decision rests on a fresh measurement; heavy work and imports stop before the disk is full, and a storage block that cannot be read refuses instead of admitting.
5. Nothing referenced is collected, a failed delivery is recovered at most once, and what could not be read is never taken for absent.
6. Private text and private targets stay out of findings, actions and links below local reach, and a configured command gets no credential of the process.
7. Values and operations come from the caller, a missing one is refused by name before any effect, and vaults do not affect each other.
