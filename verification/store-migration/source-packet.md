# Source packet of the store migration protocol

The sources of rule 2 of [the verification rules](../../docs/verification.md)
for the store migration of Open Second Brain. Every invariant of
`invariants.md` is written from the clauses quoted here, collected from
`docs/brain-store.md`, the product documentation of the protocol, and
from the public type declarations named at the end. Each clause is cited
by its document and heading, so the citation stays true after the change
that holds it is archived into `openspec/specs/`.

## S1. The migration gate and its forced release

Document: `docs/brain-store.md`, heading "2. Migrate the first machine",
and "Automatic migration".

> 1. closes a migration gate on this machine, so every write into this vault
>    made here [...] is refused while
>    it runs, with a "migration in progress" message that names the run,
>    since when it runs and how far it is (other machines keep working, and
>    so do this machine's other vaults); a hook writes nothing and does not
>    fail the session;

> If you will not
> resume the run right away, `o2b brain migrate-store --force-release-gate`
> opens the gate again; it refuses while the run that holds the gate is
> still running.

## S2. One runner per vault

Document: `docs/brain-store.md`, heading "2. Migrate the first machine",
and "5. Rolling back a machine".

> The rollback and the removal of the legacy tree hold the same gate and
> refuse the same writes.

## S3. Backup before import

Document: `docs/brain-store.md`, heading "2. Migrate the first machine".

> 2. snapshots `Brain/` and backs up every surface nothing can rebuild
>    (secrets, keys, attestations, checkpoints) into the device-local state,
>    each verified by a test restore;

## S4. Import once

Document: `docs/brain-store.md`, heading "2. Migrate the first machine".

> 3. imports every item through a journal, in batches, then re-scans until a
>    pass imports nothing, and verifies every item against the store;

> If the run is interrupted,
> `o2b brain migrate-store --resume` continues without importing anything
> twice.

## S5. A later machine waits for the cut

Document: `docs/brain-store.md`, heading "3. Migrate the later machines".

> A later machine first waits until its copy of the store holds everything
> the first machine recorded in `migration-done`. Until then it writes
> nothing, names the missing files and exits 1; run it again later, or add
> `--wait <seconds>` to keep polling.

> The records another device imported can arrive before its `migration-done`.
> They say that a first machine exists: a machine that finds them waits for
> that record too, and never migrates as the first machine.

## S6. A verification gap blocks the switch

Document: `docs/brain-store.md`, heading "2. Migrate the first machine".

> If verification finds a gap, the legacy tree is left untouched and
> the report names each missing item.

## S7. The removal waits for the cohort

Document: `docs/brain-store.md`, heading "6. Removing the legacy tree".

> The legacy tree leaves the vault only when every device of the migration
> cohort (every device id found anywhere in the legacy tree) has switched,
> been retired by you, or been retired by silence, and no device that
> switched is still waiting for its records to arrive on this machine (its
> migration mark is in the synced Brain log while its switch record is not in
> this store, or the first migration's cut has not arrived in full; a device
> retired by silence is no exception, since its store may simply never have
> reached this machine). Until then the removal refuses and names the devices
> it waits for, each with the date of its last evidence of life:

## S8. Nothing leaves unkept

Document: `docs/brain-store.md`, heading "6. Removing the legacy tree",
and "The removal without a command".

> The removal first imports any late legacy writes, then moves `Brain/` and
> `.open-second-brain/` out of the vault into a dated archive in this
> machine's device-local state. The archive leaves out only what a rebuild
> recreates (the search index, caches, generated pages): those are deleted,
> and the report says how many and how large they are and names the first
> few (`skipped`, `skipped_sizes` and `skipped_bytes` under `--json`);
> everything else is moved, not deleted.

> The `legacy-tree-removed` record names the devices retired by silence when
> the tree left, so the doctor on every machine can say why it left.

## S9. Late lines held back for a partition this machine lacks

Document: `docs/brain-store.md`, heading "The removal without a command".

> When one is, it
> starts one background worker (`o2b brain migrate-store
> --auto-remove-legacy`) that runs exactly the removal above, never with
> `--force`: every refusal of that command refuses it too (a device still on
> the legacy layout, a settings or data shard that cannot be read in full,
> items held back for a partition this machine lacks, an interrupted
> migration or rollback that holds the gate, a tree that keeps changing).

> The removal touches only `Brain/` and `.open-second-brain/`; the store
> folder `.open-second-brain-store/` and the view folder `o2b-memory/`
> stay, and neither one's walkers read the other.

## S10. Late lines once

Document: `docs/brain-store.md`, heading "4. The transition".

> An import reads what changed since the last one, not the whole tree: a
> legacy log or ledger file whose size, modification time, change time and
> inode are all unchanged is not opened, and a file that only grew is read
> from where the last import stopped, once the lines read before check out
> unchanged. Any other change (a line edited in the middle, a file replaced
> by a shorter one) is read whole, as before. The migration leaves the
> first such record, so the first import after the switch is quick too.

## S11. Rollback once

Document: `docs/brain-store.md`, heading "5. Rolling back a machine".

> Rollback restores `Brain/` from this machine's migration snapshot and its
> backups, then writes back every store record the restored tree lacks
> (signals, log events, preferences, pinned context and record pages,
> including records from other machines that arrived after the snapshot), in
> order and without duplicates. Records with no legacy form (view renders,
> migration records) stay in the store, and the report lists them.

> An
> interrupted rollback resumes without writing anything twice.

## S12. Rollback restores the whole snapshot

Document: `docs/brain-store.md`, heading "5. Rolling back a machine".

> Rollback restores `Brain/` from this machine's migration snapshot and its
> backups, then writes back every store record the restored tree lacks

> An
> interrupted rollback resumes without writing anything twice.

## Public type declarations

The migration modules under `src/core/store-migration/` declare the
public results and options the model names:

- `MigrationResult` and `MigrationOptions` of `migrate.ts`;
- `MigrateStoreOutcome` of `outcome.ts`, `rollback` of
  `rollback-outcome.ts` and `removeLegacy` of `removal-outcome.ts`;
- `RollbackResult` and `RollbackHooks` of `rollback.ts`;
- `RemovalResult` and `RemovalOptions` of `removal.ts`;
- `AutoTransitionResult` and `AutoTransitionOptions` of `auto-transition.ts`;
- `StoreMigrationHost` of `migration-host.ts`.
