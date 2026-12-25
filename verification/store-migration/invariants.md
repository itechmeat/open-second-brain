# Invariants of the store migration protocol

The twelve properties of the store migration of Open Second Brain, in the
order of the acceptance plan. Each has one sentence, its sources in
`source-packet.md`, a pair of hand-worked inputs that differ in one fact
with both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence
keys: the checks of `checks.json` (the definition as invariant id,
`-control` and `-witness`), the control's weakened rule in its row file,
the witness definition in `rows/<row>.qnt`, the seeded fault under
`faults/` and the counter of its generated histories.

The symbols are those of `decisions.md` and `mapping.md`. Every pair names
the input fact that changes the result.

## Statuses

Every row is **conformant**: its invariant passes on the ordinary model,
its control and its witness fail at the same bound, its kept trace
(`traces/<row>.json`) replays against the exported entry points at every
state, its generated property holds on the real code and reaches every
counted situation of the row (`tests/verification/store-migration/properties*.ts`),
and its seeded fault makes that property fail with the row's named wrong
result (`tests/verification/store-migration/fault-proofs-*.test.ts`). A row
is **gated** once the model checks, the trace rederivation, the replay,
the generated properties and the seeded faults run together for it. The
bounded model checks, the kept traces and the replay all pass with the
recorded bounds and the stated assumptions.

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness | Fault |
| --- | --- | --- | --- | --- | --- | --- |
| `gateHeld` | A forced release is refused while the holder of the migration gate provably runs. | S1 | conformant, gated | `SKIP_HOLDER_CHECK` | `gateHeldUnreached` | `faults/gateHeld.patch` |
| `oneRunnerPerVault` | A rollback or removal does not start while a migration of the vault runs. | S1, S2 | conformant, gated | `WEAK_GATE_CHECK` | `oneRunnerPerVaultUnreached` | `faults/oneRunnerPerVault.patch` |
| `backupBeforeImport` | No record is imported before every backup passed its test restore. | S3 | conformant, gated | `SKIP_TEST_RESTORE` | `backupBeforeImportUnreached` | `faults/backupBeforeImport.patch` |
| `importOnce` | A crash between a record and its journal row imports nothing twice. | S4 | conformant, gated | `WEAK_STORE_MARKS` | `importOnceUnreached` | `faults/importOnce.patch` |
| `laterMachineWaitsForCut` | A later machine writes nothing until the first machine's cut arrived in full. | S5 | conformant, gated | `WEAK_CUT_CHECK` | `laterMachineWaitsForCutUnreached` | `faults/laterMachineWaitsForCut.patch` |
| `removalAfterVerifiedCopy` | A verification gap blocks the switch and the removal. | S6 | conformant, gated | `IGNORE_GAP` | `removalAfterVerifiedCopyUnreached` | `faults/removalAfterVerifiedCopy.patch` |
| `removalWaitsForCohort` | The removal waits for every device still waited on. | S7 | conformant, gated | `WEAK_COHORT_CHECK` | `removalWaitsForCohortUnreached` | `faults/removalWaitsForCohort.patch` |
| `nothingLeavesUnkept` | After a crash in the archive move, every root is in the archive once and the marker is written last. | S8 | conformant, gated | `MARKER_EARLY` | `nothingLeavesUnkeptUnreached` | `faults/nothingLeavesUnkept.patch` |
| `lateLinesBeforeRemoval` | Lines held back for a partition this machine lacks put the tree back. | S9 | conformant, gated | `IGNORE_HELD_BACK` | `lateLinesBeforeRemovalUnreached` | `faults/lateLinesBeforeRemoval.patch` |
| `lateLinesOnce` | A grown or edited legacy log is imported line by line once. | S10 | conformant, gated | `IGNORE_PREFIX_CHECKSUM` | `lateLinesOnceUnreached` | `faults/lateLinesOnce.patch` |
| `rollbackOnce` | A record that arrived after the snapshot is written back once. | S11 | conformant, gated | `ABSENT_CHECK` | `rollbackOnceUnreached` | `faults/rollbackOnce.patch` |
| `rollbackRestoresWhole` | An interrupted restore resumes and restores the whole snapshot. | S12 | conformant, gated | `LATE_STATE` | `rollbackRestoresWholeUnreached` | `faults/rollbackRestoresWhole.patch` |

The check ids are the definitions above with their suffixes:
`gateHeld`, `gateHeld-control`, `gateHeld-witness`; and likewise
`oneRunnerPerVault`, `backupBeforeImport`, `importOnce`,
`laterMachineWaitsForCut`, `removalAfterVerifiedCopy`,
`removalWaitsForCohort`, `nothingLeavesUnkept`, `lateLinesBeforeRemoval`,
`lateLinesOnce`, `rollbackOnce` and `rollbackRestoresWhole`. That is 36
checks: 12 invariants expected `PASS`, 12 controls and 12 witnesses
expected `FAIL`.

The evidence keys of every row are: its checks in `checks.json`, its kept
trace `traces/<row>.json` rederived by `traces.ts --check`, its replay in
`replay.test.ts`, its generated property in `properties-rows-*.test.ts`
with the fixed seed `20261218` and its situation counters, and its seeded
fault in `faults/<row>.patch`, applied with the strict applier to a
disposable copy by `fault-proofs-*.test.ts`.

## Pairs worked by hand

Each pair is read from the quoted sources, not from the model or the code.
"Left" and "right" are the two inputs; the fact in **bold** is the only
difference.

1. `gateHeld`. Left: the gate file names a holder whose process id is
   alive with the recorded start identity. Right: the gate names a
   **holder process that is gone**. A forced release refuses while the
   holder provably runs (S1). Left: `MigrationGateBusyError`, the gate
   stays. Right: the gate is released and reads absent.
2. `oneRunnerPerVault`. Left: a migration of the vault holds the gate
   and its process lives. Right: the migration process **crashed and its
   gate is stale**. A rollback or removal starts only when the holder
   cannot run (S1, S2). Left: the start is refused with
   `MigrationGateBusyError` and the migration's gate stays. Right: a
   rollback takes the stale gate, while a removal is refused with
   `MigrationGateBusyError` and the migration's gate stays until that run
   resumes or rolls back.
3. `backupBeforeImport`. Left: every backup surface copied and its test
   restore equals the manifest hash. Right: **one backup differs from
   its manifest hash**. A backup is verified by a test restore before
   any import (S3). Left: the backup returns and import may proceed.
   Right: `MigrationBackupError` and nothing is imported.
4. `importOnce`. Left: the migration finishes in one run, each item
   recorded then journaled. Right: the run **stops after writing an
   item's record and before its journal row**, then resumes. The resumed
   run reads the store marks (S4). Both sides: the legacy item has one
   record in the store.
5. `laterMachineWaitsForCut`. Left: the later machine's store copy holds
   the first machine's whole cut. Right: the cut is **missing one
   shard**, or the records the first machine imported are here and its
   **completion record is not**. The later machine waits and writes
   nothing until its copy holds the cut (S5). Left: the migration runs as a later machine.
   Right: `MigrationWaitingError`, reported as `waiting`, no record
   written.
6. `removalAfterVerifiedCopy`. Left: every imported record is in the
   store as written. Right: **a record is missing from the store**. A
   gap blocks the switch and leaves the legacy tree untouched (S6).
   Left: the device switches, then the removal may run. Right: the
   migration reports the gap, stays unswitched, and the removal is
   refused as not switched.
7. `removalWaitsForCohort`. Left: every cohort device switched or was
   retired. Right: **one cohort device is still on the legacy layout**,
   without `--force`. The removal waits for every device still waited
   on (S7). Left: removal moves the tree. Right: `cohort-pending`, the
   tree stays.
8. `nothingLeavesUnkept`. Left: both roots move into the archive and
   then the removal marker is written. Right: the move **stops after
   the first root because the second destination is taken and what holds
   it cannot be set aside**. Every root is in the archive once and the marker is written last (S8).
   Left: the archive holds both roots and the marker exists. Right: the
   marker is absent and the vault still holds the root that did not
   move.
9. `lateLinesBeforeRemoval`. Left: the legacy tree holds only items of
   partitions this machine holds. Right: it holds a **private page while
   the machine holds only `shared`**. Held-back lines refuse the removal
   and put the tree back (S9). Left: removal moves the tree. Right:
   `held-back`, the tree remains in the vault.
10. `lateLinesOnce`. Left: the legacy log grew by one appended line.
    Right: the log has **one edited line in the prefix and one appended
    line**. The prefix checksum decides whether the file is read whole
    (S10). Left: only the appended line is imported. Right: the edited
    line is imported as its new version and the appended line once.
11. `rollbackOnce`. Left: the restored tree already holds the imported
    record. Right: a record **arrived after the snapshot** and the tree
    lacks it. A record the tree lacks is written back once, and a record
    it holds is not written again (S11). Left: the row remains one in
    the legacy log. Right: the late record appears once.
12. `rollbackRestoresWhole`. Left: a rollback completes without a crash.
    Right: the rollback **crashes after replaying a record and is
    resumed**. The restored state is recorded before replay ends, so
    the resume keeps the restored tree and continues without replaying
    twice (S12). Both sides: the snapshot's files and every replayed
    record are present once.
