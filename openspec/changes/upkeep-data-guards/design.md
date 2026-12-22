# Design

## Decision 1: read the store as files and ask its reader what is missing

The files of each held partition are searched as text, whatever their name. A file is held one piece at a time by this search. The store's own reader, asked for what is missing, holds one record at a time, and a stored payload is read whole for the payloads its text names. The search finds a reference in a blob, in a conflict copy a sync tool left and in a record of a newer format, none of which the record reader returns. What is absent cannot be seen that way, so the store's own reader reports it: a damaged shard, a shard read before and now gone, a tail that does not verify, a body that has not arrived. A partition whose identity file is lost is asked of the list of held partitions.

A record that was replaced or removed still counts. The store keeps its history, and a payload kept too long costs space while one removed too early cannot be restored.

The reading writes nothing, also not the list of shards seen, so the doctor and a dry run stay read-only.

With no payload stored there is nothing to keep, so the store is not read and no place is reported.

## Decision 2: an incomplete count names no orphan

`PayloadInventory.unread` lists each place with a reason. While it is not empty, `orphans` is empty, so no caller can remove by mistake. The gc plans again under its lock and the same rule holds there.

A link to a folder outside is an ordinary arrangement, so the folder is read like any other, and only what fails to be read there is an unread place. Each folder with a walk of its own is held by its real path. A walk that meets one leaves it out. A link into one is followed only when its target is something that walk passes over, a folder skipped by its name or a file without a text extension (never the payload folder or the snapshots); each folder so added is held as well, so links cannot loop. The walk holds the names of the folders still to read and one piece of one file, not a list of files, and names at most 100 unread places before it only counts them. A link that leads nowhere is an unread place, because it may lead to a volume that is away.

The operator can go on without a place: `--ignore-unread <place>` takes a name the gc printed. It leaves out what could not be read at that place and below it and nothing else, so a reference that can be read still counts. A part of the store cannot be named, because the doctor has a repair for it.

## Decision 2a: every vault bound to the store counts

On a machine that keeps its memory in the store, the payloads of all its vaults lie in one folder. The binding file holds one vault for a store, so a new binding now keeps the vaults it replaces under `earlier`. The gc reads the named vault, the configured one and all of these. A vault that is not there, a folder with another file id under its path, and a binding file that cannot be read or holds an entry that is no binding are unread places. A folder that took the place of a bound vault is read as well, but it is not named as a vault that was read. Binding a folder at the same path by hand accepts it as the vault, and the earlier folder is forgotten; that is a known limit. A damaged binding file is kept under another name when a vault is bound again, and as long as it is there it is an unread place, since a vault only it lists is known to nothing else. A rollback that unbinds the vault drops the vaults kept under `earlier`; that is a known limit, and a removal stays behind a recovery point. A vault bound before this change and replaced since is not known, so a payload only its pages name counts as unreferenced; the gc therefore names the vaults whose pages it read, in the dry run and in the apply.

The inventory lists and removes payloads under the machine config it counts references with. Before, the folder came from the default config, so a caller with another one could count in one store and remove from the other.

## Decision 2b: a reference scan that falls short refuses the apply

The wikilink pass names the pages and folders it could not read. A plan of the note lifecycle shows them, and an apply is refused before anything is written, because the count that `--expect` guards would be too low. The page merge refuses before it stamps the secondary. The retargeting of mentions by a correction is not covered: it reports the pages it could not change and goes on, since the correction itself is already recorded. A caller of restricted reach is told that a place could not be read, and not which. A document retirement needs no check of its own: its recovery point already fails on a page that cannot be read.

## Decision 3: below local reach the finding keeps its code

As for the store findings, the code stays and the path, the reason and the number of places are dropped. The text is the same whichever place it was, so it does not tell that a private partition exists. A missing payload that only private records name is not reported, and the count of references leaves them out.

## Decision 4: edit the text, do not print the map

`editFrontmatterText` finds the top-level lines of the named fields and replaces, adds or removes those. It then parses the result and compares it with the wanted map and text, and refuses on any difference. It also refuses when the replaced field holds a comment, a nested value or block text. A page this program wrote comes out byte for byte as the printer would write it.

`readPageForEdit` refuses a page that cannot be read or is not UTF-8. The parser answers such a page with an empty map, and a writer would print that over it. `writeEditedPage` refuses when the page changed since it was read. No refusal names a path.

Writers moved to it: heal, tier restore (CLI and MCP), bridge accept, link repair, labels, attributes, note update and append, tombstone, correction and temporal replacement, idea merge, graph import in merge mode, pin, expiration, session reference detach, content hash repair, authored-at backfill and the principle repair of the upgrade.

## Looked at and left

1. Writers that print a whole record from its fields (preferences, signals, commitments, exports) own the page they write.
2. The privacy marker restamp already refuses a page it cannot print back. It is not moved to the editor, so the rule of the specification does not cover it.
3. The evidence prune prints the whole preference page, which this program owns, and shows that in its preview. It stops with an error when a memory folder cannot be listed. The session reference repair refuses on a partial scan. Pack removal keeps a rule when the store read is incomplete.
4. Removals by age or count (write records, activation events, snapshots, the repair attic) do not depend on references.
5. The remote read of a payload still counts only session rows in the vault folder. It refuses when in doubt, so it loses nothing.
