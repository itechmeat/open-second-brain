# Design

## Decision 1. The id of a vault is told in one place

`knownVaultId` answers for the import, for `o2b brain init` and for the automatic migration, in this order: the marker `Brain/vault-id.json`; the backup of a migration this machine ran at this path; the one id a store lying in the vault names, by its settings or, before those arrive, by the marks of the imported records; the id the oldest log line of the vault leads to, when the store names that id. Two ids leave the question open. Then nothing is imported.

A store outside the vault may serve several vaults, so its records alone do not tell the id. The commands say which file to copy, because a wrong guess imports a vault twice or hands it the records of another one, and neither can be undone.

A vault without a marker with a store of another vault lying in it gets the id of that store. This cannot be told apart from a vault that lost its marker, so `o2b brain init` prints the id and its source.

## Decision 2. A machine waits for a migration that began elsewhere

Records another machine imported can arrive before its completion record. They prove that a first machine exists, so the machine waits. A machine that has received nothing at all of the first migration cannot know of it; the doctor reports `migration-done-twice` afterwards.

Of two machines that both began and were stopped, one goes on and the other waits for it. A run that may have imported goes before one that has only taken its snapshot, whichever began first. The one that has imported nothing loses nothing by waiting, and an import beside the other would write its items twice. Among runs that are equally far the older one goes, by the first record a run writes, or by the oldest line it left in the log of the vault while no record of it is here, with the device id for a tie.

The log can arrive before the files of the store. So a migration writes one more event, `store-migration-import`, into the log right before its first record. A machine that has the log and not the store then knows that there is something to wait for. If that line cannot be written, the run stops before it imports. Only where its snapshot could not be logged either does it go on with a warning, because the log then says nothing of the run at all.

Every line of a device counts, its own as well, whatever its clock said at the time, unless a rollback came after it. Both machines read the same log and so come to the same answer. A comparison with the clock of one machine made them differ after that clock was set right.

A machine that has neither a run on record nor a record of its own here does not go ahead of another machine that is importing, whatever its own lines say. It was set up again under its old name, and what it had imported may still be on its way back. It still goes ahead of a machine that only took its snapshot, because that one waits for it. When both had begun to import, the one that lost its run began earlier and its records never come, the two wait for each other. Nothing here tells that from records still on their way, so the way out is `o2b store device retire` on one of them.

The snapshot event of such a migration names the event that follows it. A snapshot event without that name is from an earlier release and leaves open whether the run imported. It is waited for like a run that may have imported. Two such runs, of which neither machine holds a record, wait for each other, because either may have finished; the way out is `o2b store device retire` on one of them only, and the text of the wait names it. An earlier release that meets the new event skips the line with a warning when it reads the log, and goes on finding the snapshot event as before.

A log shard can also arrive in part, with the line of the import cut or still to come. So a snapshot after which the log ends in a line that is not whole leaves open whether the run imported, like a snapshot of an earlier release. The same holds when a newer shard of that machine cannot be read. A crash leaves such an end too, and then nothing more comes. Two machines that both crashed there would wait for each other for ever, so each machine ends the cut line of its own log before it looks: in its own files a cut line is one whose import never began. The exception is a machine that was set up again under its old name while sync still brings its old log: it can end a line there whose rest is on the way. A log of which only the end is read changes nothing, because the import line stands after its snapshot. If it counted as open as well, two machines with long logs would never migrate.

The cut can also lie in the line of the snapshot. Then nothing whole in the log names the migration. Such a device counts as one run of which nothing is known, not even a time, and is waited for, but only under three conditions: no line in the shards looked at names a migration of it, the cut line ends its newest shard, and the line agrees with the beginning of a migration's snapshot line as far as it goes. That line always begins the same way: the time, the kind `snapshot`, and a run id that begins with `store-migration-`. A line cut within its time agrees with every event, so a machine that crashed there is waited for although it never migrated. The text of this wait claims no migration, and it names what ends the line: any later write to that log, or the retirement of a machine that is gone. The run gives no machine a place in the order. It is asked for only when no migration that is known is waited for, and the own cut line of a machine puts it ahead of nobody.

Not covered, because it cannot be told from a machine that never migrated, and waiting for every such machine would hold up vaults without a reason: a newest shard that is empty or cannot be read where no other line names a migration, a log that ends exactly before the line of the snapshot, and a cut snapshot line of a machine whose earlier, rolled back migration the log still names. An import beside such a migration can write its items twice, as before.

Two machines that migrate before the log of either has reached the other cannot know of each other. Nothing here changes that.

The formal model of the migration in `verification/store-migration` has one first machine per vault. It does not state that no machine imports after another one whose import it could have learned of. That needs a second first machine, a log and a store that arrive separately, a trace and a replay of its own. The tables of `stopped-pairs*.test.ts` cover it on the real code instead.

A line this machine quarantined counts as arrived. A person gave it up, so waiting for it would never end. If a good copy of the line arrives after the import, what it holds can be in the store twice.

The way out for a machine that is gone is `o2b store device retire`. If that machine comes back, the part that had not arrived is in the store twice, and the advice says so.

A first machine that finished and whose last files never arrive leaves no way out but waiting. Nothing is lost: a machine that has not migrated keeps working on its files. Going on without those files could drop items without a word, so it is not offered.

## Decision 3. `o2b index` writes nothing where there is no `Brain/`

The list of pages belongs to that folder and nothing reads it elsewhere. A second place for it would be one more file to keep in step, so the command says that there is none and exits 0.

## Decision 4. One plan for the names of the previous indexes

The check before the build and the swap follow the same plan. An index goes only when another one that passes its check and stays where it is holds at least as many stored embeddings. The new index does not count until it is live. An index whose embeddings cannot be counted is never removed.

Three things only the swap can know: whether a removal succeeds, whether a search holds a damaged live index (it is waited for, up to 30 seconds), and whether that index goes away during the wait. In these cases the rebuild is refused after its build. What it computed then is computed again by the next rebuild, also when the resume of a rebuild is on; what was stored before is not touched.

## Decision 5. A read never creates the index file

A search opened the file first and made its journals by name later, so a swap in between left an empty index. A read now opens an existing file only, and opens again when the file under it was exchanged. After repeated exchanges it is refused with an error, never answered from the index that was replaced.
