# Design

## Decision 1. The id of a vault is told in one place

`knownVaultId` answers for the import, for `o2b brain init` and for the automatic migration, in this order: the marker `Brain/vault-id.json`; the backup of a migration this machine ran at this path; the one id a store lying in the vault names, by its settings or, before those arrive, by the marks of the imported records; the id the oldest log line of the vault leads to, when the store names that id. Two ids leave the question open. Then nothing is imported.

A store outside the vault may serve several vaults, so its records alone do not tell the id. The commands say which file to copy, because a wrong guess imports a vault twice or hands it the records of another one, and neither can be undone.

A vault without a marker with a store of another vault lying in it gets the id of that store. This cannot be told apart from a vault that lost its marker, so `o2b brain init` prints the id and its source.

## Decision 2. A machine waits for a migration that began elsewhere

Records another machine imported can arrive before its completion record. They prove that a first machine exists, so the machine waits. A machine that has received nothing at all of the first migration cannot know of it; the doctor reports `migration-done-twice` afterwards.

Of two machines that both began and were stopped, the one that began first goes on and the other waits for it. Every machine tells the order from the same facts: the list of machines a run records before it imports, and, until that is written, the mark the run left in the log of the vault, with the device id for a tie. A machine counts its own mark only while the run that wrote it has not ended.

A line this machine quarantined counts as arrived. A person gave it up, so waiting for it would never end.

The way out for a machine that is gone is `o2b store device retire`. If that machine comes back, the part that had not arrived is in the store twice, and the advice says so.

A first machine that finished and whose last files never arrive leaves no way out but waiting. Nothing is lost: a machine that has not migrated keeps working on its files. Going on without those files could drop items without a word, so it is not offered.

## Decision 3. `o2b index` writes nothing where there is no `Brain/`

The list of pages belongs to that folder and nothing reads it elsewhere. A second place for it would be one more file to keep in step, so the command says that there is none and exits 0.

## Decision 4. One plan for the names of the previous indexes

The check before the build and the swap follow the same plan. An index goes only when another one that passes its check and stays where it is holds at least as many stored embeddings. The new index does not count until it is live. An index whose embeddings cannot be counted is never removed.

Three things only the swap can know: whether a removal succeeds, whether a search holds a damaged live index (it is waited for, up to 30 seconds), and whether that index goes away during the wait. In these cases the rebuild is refused after its build. What it computed then is computed again by the next rebuild, also when the resume of a rebuild is on; what was stored before is not touched.

## Decision 5. A read never creates the index file

A search opened the file first and made its journals by name later, so a swap in between left an empty index. A read now opens an existing file only, and opens again when the file under it was exchanged. After repeated exchanges it is refused with an error, never answered from the index that was replaced.
