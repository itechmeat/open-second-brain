# Design

## One rule, at the sender

`pageTextForRemote` answers for a page: its text, or why it stays (`private`, `unreadable`, `internal`). It rests on `isPathReadableAtReach`, so the visibility, the informal marks, tensions and store records are judged as for a remote reader. Added to it is only what that reader does not say: a head that names a visibility in a form the reader drops silently, or takes for plain words, is `unreadable`. A name of an entity is judged by the same marks and by the partition that holds its page, because that module may not load the page reader.

The embedding phase asks it for each pending page, whatever plan it was handed, and once more before each batch. The text of the page must still be the text that was indexed; else it waits for the next index run and stays counted as pending, since a vector is still owed. A plan, a preview and the census use the same function, so what is announced and what is sent agree.

The semantic duplicate finders leave out what may not be sent. They have no caller in the product yet; the lexical finders, which the hygiene scan runs, compare every page as before. A document that is a record of the store stays here like every store record.

An ordinary page must not be held back by it: a word of a list is a tag, not a mark, and text that only looks like a head after a title and a rule is a head only when a fence ends it and every line between could stand in one.

## Pages that repeat a page

A tension quotes two notes, a pledge the page its promise was read from; a distillation and an ingest summary restate one source. Such a page does not say where on the note a sentence stood, so it is sent only when the note gives everything: it is readable, its visibility can be told, and it holds no private region. Notes that repeat notes are followed, and two that name each other end the question.

For a remote reader the older question stays: may that reader see the note. It now covers pledges and restated pages in the shared page rule. A pledge whose page is gone is withheld, as a tension is. A restated source may be an address, a file elsewhere or a deleted page; then the page is judged by its own mark.

Tension pages written before are not rewritten. The page is the owner's to read, a new detection refreshes the quotes, and until the region is gone nothing of the page is sent.

## The reranker and the decision model

`sendableVisibility` and `pageEgressFacts` ask the unclear check and the stricter question only when the text leaves the machine, and the address decides that by the function the embedding path uses. One hosted entry in the chain of a decision model is enough. The rule for private records of topics is as before.

## The address

The configured URL is the address used: requests refuse redirects. The runtime sends a loopback request through a proxy when one is set, so a loopback host is this machine only while no proxy variable applies to it. The hosts are those that may already use plain http.

The runtime reads the exemptions in two spellings, `NO_PROXY` and `no_proxy`. When both are set the lists may disagree, so both must name the host.

## The cost

A search without a hit asks only whether some page is still owed a vector, and stops at the first. A remote status reads no page, because it says no count. The pages of the memory records are built once for a run and not for every batch; a page of the store itself is built again. Without a provider on another machine none of this runs.

## A page that becomes private

Its vectors are kept. They lie in the index on this machine, still describe the page, and search shows them only to a reader who may see the page. Dropping them would take meaning search from that reader and protect nobody. New text is not sent, so an edited part has no vector until the page is public again or the provider is local.

## Ranking

A chunk without a vector loses the semantic share of a hybrid score. For a chunk left out on purpose the share is the best semantic score of the pool, scaled by the chunk's keyword score; in rank fusion it counts in the semantic lane at its keyword position. A chunk that merely waits for a vector is ranked as before.
