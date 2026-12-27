# Proposal

## Why

With semantic search switched on and a provider on another machine, Open Second Brain sent the text of every indexed page to that provider, private pages included. The rule every remote reader and the reranker follow was not asked on this path. The owner decided that private text is not sent, and accepts that such pages are found by words and not by meaning.

## What Changes

1. Text goes to an embedding provider on another machine only when a remote reader may read it: the page rule that exists, with private regions cut. What cannot be told counts as private.
2. The rule stands where page text is sent, so the incremental index, the rebuild, the backfill, retries and the benchmark index all pass it. The three duplicate finders ask the same page rule.
3. A provider is on this machine when it computes here or when its address is a loopback host that no proxy stands before. Everything else is another machine.
4. Text left out is counted apart from text that still waits. No index run is asked for because of it.
5. In a hybrid search a page left out takes the semantic share from its own keyword score.

6. A page that repeats another one follows it: a tension, a pledge, a distillation and an ingest summary stay while the page they repeat is private, unclear or holds a private region. The tension detector reads no private region.
7. The reranker, the rerank probe and the decision model ask the same rule when they run on another machine, for every use that sends text of a page or a skill. On this machine they get what they got.
8. The lists the product writes over the vault (the page index, bridge and hallway proposals, clusters, forecasts, triggers, the reports of the nightly pass) name notes that may be private. They count like the digests: not sent, and not readable for a remote reader.
9. What is made of a marker has the visibility of the note the marker stands in: the signal, the fact and the skill draft, and through them the rules and skills. A marker inside a private region is private.
10. A private record goes to a decision model by the address rule of every other sender, so a proxy before a loopback host counts here too.
11. A remote caller gets no number from which the count of the withheld text can be worked out.

12. A page the product writes takes a private name or text only when it is private itself. Where a page would lose its reader for it, the private part is left out instead: the evidence lines of an open rule, the link of a retired rule to a private successor, private commit drafts in an open list of decisions, the link of an open entity page to a private survivor.
13. A page whose visibility cannot be told is closed to a remote reader as a private page is, with the answer a missing page gives. Reading on this machine does not change.
14. A private region of an open page is replaced by a placeholder for a remote reader, and links, tags and headings inside it are left out of reports. A caller that is shown the placeholder cannot write over the region.
15. A claim, a log row and a recall record that cite a note follow it for a remote reader however the reference is written, by the name of the note alone too. Where several notes have the name, one private note among them is enough. A refusal names no page its caller may not read.
16. Of an address in the place of a `Bearer` token the user and the password are hidden, not the scheme alone. Its host and path stay readable.

The text of a query is sent as before. No setting is added.

## What it does not give

- Text sent by an earlier release cannot be called back.
- The records of the brain store, the logs and the digests are not embedded remotely any more, because a remote reader may not read them either.
- The dream agent and the research service keep their own rules.
- Signals, rules and skill drafts that an earlier release made of a marker in a private note keep the visibility they were written with.
- A mark in a form no frontmatter has is plain text, and text copied by hand into another page is not recognised.
- Some figures of a remote answer still count a page that is left out: the number of candidates behind a short search, the number of indexed pages, the numbers of the chunks of a page, and whether a check over private entities is listed. None of them holds a name or a text.
- A write to the name of a page that is left out is refused, so the caller learns that the name is taken. In a brain of files an entity named again from another machine is answered as updated, with its id. What another machine files from a private note is private as well, so that caller does not find it again.
- A successor, a link or a relation the owner names in a command is written as it is named, on an open page too.
- A private capture is not filed; carrying its mark over to the page it would become is left for later.
- An evidence line about a note that was deleted cannot be judged any more. A retired page, a mined draft and an entity page that exist are not written again.
- A claim or a log row whose link names no note stays visible, also when the note was private and is deleted. A word without brackets in the text of a log row is no reference. A whole reference that ends in `.md` and leads to no file is held back, also in double brackets.
- The order of search results and the number of times recall found a gap rest on every recall record, also on one that cites a private note.
- In an address in the place of a `Bearer` token, a quote before a space, a comma, a semicolon, a colon or a closing bracket ends the string around the address, also when the user name or the password holds the two as they are. The one exception is a quote right before the colon after the user name, unless a space, a quote or an opening bracket follows that colon.
- A reader with only the store and no vault is asked for the id of a rule as it is written, not in another letter case.
- What a marker made does not follow its note later: it has the visibility the note had when the marker was read. A signal that exists already is not written again when a private note repeats it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `search-module`: which text an embedding provider, a reranker and a decision model on another machine get, and how a page without a vector is counted and ranked.

## Impact

- `src/core/search`, `src/core/decision-model` and its callers, the marker scan and the capture of a conversation, the skill drafts, the page rule in `src/core/sources/provenance/reach-read.ts`, the duplicate finders, the doctor check, and the documents. No load point gains a file.
- The JSON answers of index, status, check and backfill gain one optional field. The doctor gains one advice code.
- `search-module` is defined by the open change `search-door`; this change adds to it.
