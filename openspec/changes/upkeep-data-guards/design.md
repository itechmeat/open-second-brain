# Design

## Decision 1: read the store as files and ask its reader what is missing

The files of each held partition are searched as text, whatever their name. That finds a reference in a blob, in a conflict copy a sync tool left and in a record of a newer format, none of which the record reader returns. What is absent cannot be seen that way, so the store's own reader reports it: a damaged shard, a shard read before and now gone, a tail that does not verify, a body that has not arrived. A partition whose identity file is lost is asked of the list of held partitions.

A record that was replaced or removed still counts. The store keeps its history, and a payload kept too long costs space while one removed too early cannot be restored.

The reading writes nothing, also not the list of shards seen, so the doctor and a dry run stay read-only.

With no payload stored there is nothing to keep, so the store is not read and no place is reported.

## Decision 2: an incomplete count names no orphan

`PayloadInventory.unread` lists each place with a reason. While it is not empty, `orphans` is empty, so no caller can remove by mistake. The gc plans again under its lock and the same rule holds there.

A link is not followed. A link to a file or folder inside the vault is met by the walk itself. A linked text file outside is read. A link to a folder outside, or to nowhere, is an unread place.

## Decision 3: below local reach the finding keeps its code

As for the store findings, the code stays and the path, the reason and the number of places are dropped. The text is the same whichever place it was, so it does not tell that a private partition exists. A missing payload that only private records name is not reported, and the count of references leaves them out.

## Decision 4: edit the text, do not print the map

`editFrontmatterText` finds the top-level lines of the named fields and replaces, adds or removes those. It then parses the result and compares it with the wanted map and text, and refuses on any difference. It also refuses when the replaced field holds a comment, a nested value or block text. A page this program wrote comes out byte for byte as the printer would write it.

`readPageForEdit` refuses a page that cannot be read or is not UTF-8. The parser answers such a page with an empty map, and a writer would print that over it. `writeEditedPage` refuses when the page changed since it was read. No refusal names a path.

Writers moved to it: heal, tier restore (CLI and MCP), bridge accept, link repair, labels, attributes, note update and append, tombstone, correction and temporal replacement, idea merge, graph import in merge mode, pin, expiration, session reference detach, content hash repair, authored-at backfill and the principle repair of the upgrade.

## Looked at and left

1. Writers that print a whole record from its fields (preferences, signals, commitments, exports) own the page they write.
2. The privacy marker restamp already refuses a page it cannot print back.
3. The evidence prune prints the whole preference page, which this program owns, and shows that in its preview. It stops with an error when a memory folder cannot be listed. The session reference repair refuses on a partial scan. Pack removal keeps a rule when the store read is incomplete.
4. Removals by age or count (write records, activation events, snapshots, the repair attic) do not depend on references.
5. The remote read of a payload still counts only session rows in the vault folder. It refuses when in doubt, so it loses nothing.
