# Design

## One rule, at the sender

`pageTextForRemote` answers for a page: its text, or why it stays (`private`, `unreadable`, `internal`). It rests on `isPathReadableAtReach`, so the visibility, the informal marks, tensions and store records are judged as for a remote reader. A head that names a visibility in a form the parser drops silently, or takes for plain words, is `unreadable`. A name of an entity is judged by the same marks and by the partition that holds its page, because that module may not load the page reader.

The embedding phase asks it for each pending page, whatever plan it was handed, and once more before each batch. The text of the page must still be the text that was indexed; else it waits for the next index run and stays counted as pending, since a vector is still owed. A plan, a preview and the census use the same function, so what is announced and what is sent agree.

The semantic duplicate finders leave out what may not be sent. They have no caller in the product yet; the lexical finders, which the hygiene scan runs, compare every page as before. A document that is a record of the store stays here like every store record.

The parser of the frontmatter asks whether the visibility can be told, once for each page it reads, and hands the answer on with the fields. Every reader that judges a page by its fields therefore closes such a page to a remote reader as it closes a private one, and no reader has a definition of its own. The answer is no field: it is not listed, written or stored. The local reader is asked nothing. A writer that replaces such a page writes the reservation out plainly, or the page would open with the change.

An index keeps what an earlier run read of a page. The file decides as well, so a page that an older index took for open is closed at once.

An ordinary page must not be held back by it: a word of a list is a tag, not a mark, and text that only looks like a head after a title and a rule is a head only when a fence ends it and every line between could stand in one.

## Pages that repeat a page

A tension quotes two notes, a pledge the page its promise was read from; a distillation and an ingest summary restate one source. Such a page does not say where on the note a sentence stood, so it is sent only when the note gives everything: it is readable, its visibility can be told, and it holds no private region. Notes that repeat notes are followed, and two that name each other end the question.

For a remote reader the older question stays: may that reader see the note. It now covers pledges and restated pages in the shared page rule. A pledge whose page is gone is withheld, as a tension is. A restated source may be an address, a file elsewhere or a deleted page; then the page is judged by its own mark.

Tension pages written before are not rewritten. The page is the owner's to read, a new detection refreshes the quotes, and until the region is gone nothing of the page is sent.

A distillation or a summary may name its source by an absolute path, or without the ending of the file. Both are looked up in the vault before the page is judged by its own mark.

## Lists over the vault

The page index and the proposals, clusters, forecasts and stage reports name notes and carry no mark that says whose. Filtering each at the time it is written would make one file differ by reader, so they are held as a kind, by their place, like the digests and the logs. The two tools that show a remote caller single rows of such a file judge the file by its own mark and each row by the notes it names.

## What a marker makes

A pledge already takes the visibility of its page. The signal, the fact and the skill draft of a marker now do the same, and the folds that make rules out of signals and skills out of drafts already take the strictest visibility of what they were made of. The visibility is taken from the text the scan has just read. A head that cannot be told makes a private record, as it holds the page itself. The parser says of each marker whether its lines touch a private region, so the scan and the capture of a conversation need no rule of their own. Facts that are recognised without a marker are not taken from a private region at all.

A record is not written twice, so a signal that an open note made stays open when a private note says the same.

## A page about something private

A page the product writes about another page has two ways to keep a secret: be private, or leave the name out. The first is right where the page is made of the private thing: an entity that takes over a private one, a draft of a private commit, a stub that a private note asked for, a handoff of a session that changed a private page.

The second is right where the page is a rule others follow. An open rule that is merged into a private one stays open as retired. Were it to vanish, a remote reader who follows it would never learn that it ended; its page says that and names the log entry, and there the owner finds the successor. Only the link goes, because it carries the principle of the successor. The store keeps the whole link in the private part and the bare state in the shared one, which says the same, and a rollback writes the page by the same rule. The evidence lines of an open rule are chosen each time the page is written, so a page of an earlier release loses such a line at the next pass; the log and the counters keep the use. An open entity page keeps its old link when the survivor is private, as the shared version of such a page does on a machine that has only the store: the doctor names the link and the owner decides. The duplicate merge of rule pages has no such half: it writes the name of the page that stays into every page that links the other, so it refuses the pair.

A writer that replaces a page reads its fields first, and a mark the reader cannot parse would be gone after the write. The read for such a write returns the mark as a plain one.

## The reranker and the decision model

`sendableVisibility` and `pageEgressFacts` ask the unclear check and the stricter question only when the text leaves the machine, and the address decides that by the function the embedding path uses. One hosted entry in the chain of a decision model is enough. Whether a private record of a topic may be sent is decided by the same address rule. The label suggestions get the page rule as an operation of the entry, because their module may not load it.

## The address

The configured URL is the address used: requests refuse redirects. The runtime sends a loopback request through a proxy when one is set, so a loopback host is this machine only while no proxy variable applies to it. The hosts are those that may already use plain http.

The runtime reads the exemptions in two spellings, `NO_PROXY` and `no_proxy`. When both are set the lists may disagree, so both must name the host.

## The cost

A search without a hit asks only whether some page is still owed a vector, and stops at the first. A remote status reads no page, because it says no count. A page the index holds as private is settled by the index and not opened, so a brain with many private pages does not read them again for every such search. A page that repeats another one, or whose mark cannot be told, is still opened: some hundredths of a millisecond each. The pages of the memory records are built once for a run and not for every batch; a page of the store itself is built again. Without a provider on another machine none of this runs.

A status on this machine opens the pages the index holds as private, to name those whose mark cannot be told: about a hundredth of a millisecond each.

The check of a head looks at each line a fixed number of times, however the lines are arranged.

## A page that becomes private

Its vectors are kept. They lie in the index on this machine, still describe the page, and search shows them only to a reader who may see the page. Dropping them would take meaning search from that reader and protect nobody. New text is not sent, so an edited part has no vector until the page is public again or the provider is local.

## Ranking

A chunk without a vector loses the semantic share of a hybrid score. For a chunk left out on purpose the share is the best semantic score of the pool, scaled by the chunk's keyword score; in rank fusion it counts in the semantic lane at its keyword position. A chunk that merely waits for a vector is ranked as before.
