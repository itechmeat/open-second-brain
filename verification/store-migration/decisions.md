# Decisions of the store migration model

The choices of the model of the store migration protocol of Open Second
Brain and why they were made. The rules are those of
[the verification rules](../../docs/verification.md); the design is
Decision 2 of the change `preparatory-cuts`.

## Boundary

Inside the model is the durable state of one machine of the migration
and the decisions the protocol makes over it:

- the device-local migration gate and its holder;
- the backup state and whether its test restore passed;
- the journal rows, the store records carrying `migrated` marks, and the
  import phase of a first or later machine;
- the import marks of the first machine's records, its `migration-done`
  cut and whether this machine's copy holds it in full;
- the migration cohort, its switched, retired and in-flight device sets,
  the switch record and whether this machine holds a partition an item needs;
- the removal journal, the vault roots (`Brain/` and
  `.open-second-brain/`), the archive roots and the removal marker;
- the legacy log lines read before and after a change, and the records a
  rollback writes back into the restored tree;
- the rollback's restored state file and the replay journal.

The environment is as it is: a holder may be alive or gone, a backup copy
may differ from its manifest, the process may crash between a record and
its journal row, between archive moves, or during replay, the first
machine's cut may be missing or short, the records it imported may be here
before its completion record is, a cohort device may not have
switched or its records may still be in flight, a legacy page may belong
to a partition this machine lacks, a legacy log may grow or have an edited
prefix, and a record may arrive after the snapshot. No assumption forbids
a bad step.

## Outside the model

The format of the store engine and its shard reader, the contents of the
user's vault pages beyond their item identity, the wording of every CLI
report, the search index, the view writer, the dream owner, the shell
and the spawn of the automatic worker, the HTTP page of the pulse board,
the sync transport and the Windows ACL programming interface. The identity
marker of the vault (`vault-id.json`) and where its id comes from when the
marker is gone are outside too: the model has one vault, and
`tests/core/store-migration/one-import-table.test.ts` generates the states
of the marker. A machine that has received nothing at all of the first
migration cannot know of it; `migration-done-twice` reports that. Which of
two stopped first machines goes on, and the log line that says an import
begins, are outside as well: the model has one first machine, and the tables
of `tests/core/store-migration/stopped-pairs*.test.ts` run every pair on the
real code. The model uses small integer counts for data that runs over many
files or records: the number of roots, the number of legacy log lines and
the number of items a cut names. Every comparison the properties depend on
keeps its outcome when the counts stand for any larger finite population.

## Model layout

`rows/domain.qnt` holds the vocabulary every row shares: the rule name
`NO_RULE`, the `Spec` of a row's action choices and the scheduled `Step`.
Each row has one file `rows/<row>.qnt` with four modules:

- `<row>Row` holds the row's durable facts, the mechanism that reads and
  writes them (`<row>Init`, `<row>Enabled`, `<row>Step`), the invariant
  predicate `<row>Holds` and the witness situation `<row>Reached`. The
  mechanism compares the facts the way the protocol compares them: backup
  copy contents with the manifest hashes, store marks with journal rows,
  shard records with the first machine's cut, the journal and store with
  the switch, the cohort, switched, retired and in-flight sets with the
  removal guard, the archive move loop with its destination collision, the
  archive's held-back items with the partition set and put-back, the prefix
  checksum with the incremental read, the restored snapshot items with
  store records, and the recorded restored state with the resumed restore.
  Each control weakens exactly one guard inside such a mechanism.
- `<row>Machine` is the same bounded state machine in every row: its five
  named actions `attempt`, `deliver`, `crash`, `resume` and `idle` call the
  row's functions, with `step` the top-level choice of them. `attempt`
  takes a row operation, `deliver` an environment change (a corrupted
  backup copy, a late shard record, a collision, a late legacy page, an
  edited or grown file, a late store record), `crash` a process death or
  pid reuse and `resume` a continuation after a crash.
- `<row>Model` instantiates the machine with no rule weakened and
  defines the invariant `<row>` and the witness `<row>Unreached`, false
  exactly when the situation is reached.
- `<row>Control` instantiates the same machine with the row's one rule
  weakened and checks the same invariant.

This layout follows rule 12's one-file-per-invariant form.
`tests/verification/store-migration/machines.test.ts` holds the headers,
machines, ordinary models and controls identical apart from the row's
names and the control's rule, as `tests/verification/pulse/machines.test.ts`
does for `verification/pulse/`.

## State and actions

Each row's state is its durable facts and the observations the mechanism
computes from them; no state variable is a copy of a transition rule's
condition. An action records the action name in `act` and its choice in
`choice`, and in a guided run advances its position in the schedule.
Occurrences stay distinct: two legacy lines with equal content are two
item keys and two records, two cohort devices are two pending devices,
and a changed legacy line is a new version of that line. The environment
is not fixed at `init`: a crash can kill or reuse a holder, a backup copy
can be corrupted after the manifest is written and before its test
restore, a shard record can arrive late or be delivered twice, an event
shard can be lost after import and before verification, a removal can meet
a destination collision it cannot set aside or resume from its archive, lines can be appended
and edited, a late store record can arrive, a switched device's records
can be in flight or arrive, and a second runner can attempt the gate while
the first holds it.

## Guided export

Every machine is parameterized by `rule`, `guided`, `INITIAL` and
`SCHEDULE`. The ordinary model and the control use `guided = false` with
an empty schedule. The trace export uses `guided = true` with one
schedule of action names and choices and one initial variant, which
narrows the initial choice and the actions of `step` and changes no
guard, update or predicate. `traces.ts --check` rederives every kept trace
from the current model on the TypeScript simulator, which downloads
nothing and needs no solver, and compares the whole trace as data,
including each step's action and choice. An edited state or a stale
schedule fails the comparison.

## Generated properties and seeded faults

Each row's generated property draws a fixed number of histories from the
fixed seed `20261218` and checks both sides of its pair with counters.
The counted situations are:

| Row                        | Counted situations                 |
| -------------------------- | ---------------------------------- |
| `gateHeld`                 | `live`, `dead`                     |
| `oneRunnerPerVault`        | `live`, `dead`                     |
| `backupBeforeImport`       | `valid`, `tampered`                |
| `importOnce`               | `crash`, `clean`                   |
| `laterMachineWaitsForCut`  | `cutPresent`, `cutShort`, `cutMissing`, `completionMissing` |
| `removalAfterVerifiedCopy` | `gapBlocked`, `cleanRemoved`       |
| `removalWaitsForCohort`    | `clean`, `pending`, `forced`, `inFlight` |
| `nothingLeavesUnkept`      | `one`, `two`, `clean`, `collision` |
| `lateLinesBeforeRemoval`   | `free`, `heldBack`, `resumed`      |
| `lateLinesOnce`            | `append`, `editAppend`, `edit`     |
| `rollbackOnce`             | `snapshot`, `late`                 |
| `rollbackRestoresWhole`    | `whole`, `crashAfterReplay`, `crashDuringRestore` |

Each situation must be reached by at least ten histories; a generator
that misses a side fails its counter even when every history holds. A
violation names the row's wrong result first (`WRONG_RESULTS` in
`properties.ts`):

| Row                        | Named wrong result                 | Fault guard removed                                                |
| -------------------------- | ---------------------------------- | ------------------------------------------------------------------ |
| `gateHeld`                 | `forced-release-while-holder-runs` | the holder check of `forceReleaseGate` in `quiesce.ts`             |
| `oneRunnerPerVault`        | `second-runner-started`            | the live-holder check of `holdGateFor` in `quiesce.ts`             |
| `backupBeforeImport`       | `unverified-backup-accepted`       | the test-restore hash comparison in `backup.ts`                    |
| `importOnce`               | `duplicate-import`                 | the store-mark read on resume in `journal.ts`                      |
| `laterMachineWaitsForCut`  | `later-machine-wrote-before-cut`   | the cut comparison in `migration-records.ts`                       |
| `removalAfterVerifiedCopy` | `removal-on-unverified-copy`       | the gap refusal before the switch in `migrate.ts`                  |
| `removalWaitsForCohort`    | `removal-before-cohort`            | the pending-cohort refusal in `removal.ts`                         |
| `nothingLeavesUnkept`      | `marker-before-roots-moved`        | the marker written after the root moves in `removal.ts`            |
| `lateLinesBeforeRemoval`   | `tree-left-held-back-lines`        | the held-back refusal and put-back in `removal.ts`                 |
| `lateLinesOnce`            | `edited-line-missed`               | the prefix checksum check in `legacy-scan.ts`                      |
| `rollbackOnce`             | `record-written-twice`             | the absent-record check in `rollback.ts`                           |
| `rollbackRestoresWhole`    | `resumed-restore-lost-record`      | the restored-state check before a resumed restore in `rollback.ts` |

The fault of `nothingLeavesUnkept` writes the removal marker before the
archive moves, as its property names. Each patch is applied with the strict
applier to a disposable copy of the tree; the unpatched staged copy passes
the row's property, and the patched copy reports the named wrong result.

## Bounds and assumptions

The table is read by `tests/verification/store-migration/completeness.test.ts`
and holds the invariant ids and bounds of `checks.json`. Each check's
`maxSteps` is the bound of its row, the same for its invariant, its
control and its witness.

| Id                         | Bound   | Actors, data and assumptions                                                                                                                        |
| -------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gateHeld` | 3 steps | one gate with its recorded pid and start identity, a live or dead holder, pid reuse, a forced release |
| `oneRunnerPerVault` | 3 steps | one held migration gate, a live or dead holder, pid reuse, a rollback or removal second runner |
| `backupBeforeImport` | 4 steps | three backup surfaces with their contents, a manifest of the copied hashes, a copy corrupted after the manifest and before its test restore or none, copy, test restore then import |
| `importOnce` | 3 steps | two legacy items of equal content, a crash between a record and its journal row, a second runner while the user holds the gate, a resume |
| `laterMachineWaitsForCut` | 4 steps | two devices, one first-machine cut of two records whose shards are short, whose last record is missing or whose completion record has not arrived, late and duplicate shard delivery, one later machine |
| `removalAfterVerifiedCopy` | 4 steps | two legacy items, a clean store or an event shard lost after import and before verification, import, verification then removal |
| `removalWaitsForCohort` | 4 steps | cohort, switched, retired and in-flight device sets with zero, one or two pending devices at the start, a device switching or retiring, a late device, a switched device whose records are in flight or arrive, forced or not, one removal |
| `nothingLeavesUnkept` | 5 steps | one or two legacy roots, a destination collision stopping the move loop, a resume, the marker last |
| `lateLinesBeforeRemoval` | 4 steps | one legacy tree, a private page in the vault or in an interrupted removal's archive, a fresh or resumed removal with put-back, a missing or held partition |
| `lateLinesOnce` | 4 steps | one legacy log with one or two lines, an append, an edited prefix and an append, or an edited line alone, first import then late import |
| `rollbackOnce` | 4 steps | one record present in the snapshot and one arrived after it or delivered twice, a second runner on a live gate, a crash of the holder, one rollback |
| `rollbackRestoresWhole` | 5 steps | one snapshot, one late store record, a crash during the restore, after the tree restore before the state record, after the state record or after replay, a resumed restore |

All properties are safety properties, reported as no violation up to the
bound. The model assumes the store's own lock primitive and its atomic
renames, as declared by the existing storage and append protocols; the
model does not assume a failure detector beyond the liveness facts the
protocol records in its gate.

## Kept traces

`traces/` keeps one guided trace per row. Each starts from the row's
`init`, takes the named actions and choices of `schedules.ts` and records
the action, its choice and the row's state after every step.
`tests/verification/store-migration/traces.ts --check` rederives all
twelve traces from the current rows and compares them as data. A trace
edited in any state or choice, or a model action whose update changes,
fails the check. The replay adapter observes every state field from the
durable files, the store, the gate and the real call's result: it supplies
no value from the schedule and derives no phase or flag from the last
action. The removal trace replays the collision interruption and the
resume as two real calls that leave and then finish the journal; the
rollback trace replays the restore, the recorded state, the replay
crash and the resumed restore through the existing hook.

## Budget

Rule 13 gives this protocol its own leg of `verification-protocol` with
the timeout of 30 minutes; half of that leg is 15 minutes (900,000 ms).
The measured warm sum covers `bun run verify:models --only store-migration --json`
(36 model checks) and `bun tests/verification/store-migration/traces.ts --check`
(12 rederived traces). Three warm runs on the development machine are
recorded here with the load average at each run; the sum stayed within
the budget with no bound lowered and no escalation needed.

| Run | Machine load     | Model checks | Trace rederivation | Warm sum   |
| --- | ---------------- | ------------ | ------------------ | ---------- |
| 1   | 3.76 3.76 2.81   | 167,768 ms   | 2,084 ms           | 169,852 ms |
| 2   | 4.84 4.19 3.13   | 167,091 ms   | 2,119 ms           | 169,210 ms |
| 3   | 4.05 3.79 3.13   | 165,875 ms   | 2,042 ms           | 167,917 ms |

The runs used Bun 1.4.5, OpenJDK 25.0.5.1, Quint 0.35.0 and Apalache
0.62.4 on a 16-core Linux machine. The largest warm sum is 169,852 ms,
about 19 percent of the 900,000 ms budget, so the checks fit their leg
without lowering a bound and without an escalation. In the same check,
replacing one control's model by its invariant (`gateHeld-control` using
`gateHeldModel`) made that control report `PASS` against its expected
`FAIL` and made `verify:models --only store-migration` exit 1.
