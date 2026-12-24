# Design

## One rule, at the sender

`pageTextForRemote` answers for a page: its text, or why it stays (`private`, `unreadable`, `internal`). It rests on `isPathReadableAtReach`, so the visibility, the informal marks, tensions and store records are judged as for a remote reader. Added to it is only what that reader does not say: a head that names a visibility in a form the reader drops silently, or takes for plain words, is `unreadable`. A name of an entity is judged by the same marks and by the partition that holds its page, because that module may not load the page reader.

The embedding phase asks it for each pending page, whatever plan it was handed, and once more before each batch. The text of the page must still be the text that was indexed; else it waits for the next index run and stays counted as pending, since a vector is still owed. A plan, a preview and the census use the same function, so what is announced and what is sent agree.

The semantic duplicate finders leave out what may not be sent. They have no caller in the product yet; the lexical finders, which the hygiene scan runs, compare every page as before. A document that is a record of the store stays here like every store record.

## The address

The configured URL is the address used: requests refuse redirects. The runtime sends a loopback request through a proxy when one is set, so a loopback host is this machine only while no proxy variable applies to it. The hosts are those that may already use plain http.

## A page that becomes private

Its vectors are kept. They lie in the index on this machine, still describe the page, and search shows them only to a reader who may see the page. Dropping them would take meaning search from that reader and protect nobody. New text is not sent, so an edited part has no vector until the page is public again or the provider is local.

## Ranking

A chunk without a vector loses the semantic share of a hybrid score. For a chunk left out on purpose the share is the best semantic score of the pool, scaled by the chunk's keyword score; in rank fusion it counts in the semantic lane at its keyword position. A chunk that merely waits for a vector is ranked as before.
