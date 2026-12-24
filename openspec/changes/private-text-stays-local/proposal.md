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
8. A remote caller gets no number from which the count of the withheld text can be worked out.

The text of a query is sent as before. No setting is added.

## What it does not give

- Text sent by an earlier release cannot be called back.
- The records of the brain store, the logs and the digests are not embedded remotely any more, because a remote reader may not read them either.
- The dream agent and the research service keep their own rules.
- A mark in a form no frontmatter has is plain text, and text copied by hand into another page is not recognised.
- Signals that inline markers wrote out of a note, and rules derived from them, are records of their own and do not follow the note.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `search-module`: which text an embedding provider, a reranker and a decision model on another machine get, and how a page without a vector is counted and ranked.

## Impact

- `src/core/search`, `src/core/decision-model` and its callers, the page rule in `src/core/sources/provenance/reach-read.ts`, the duplicate finders, the doctor check, and the documents. No load point gains a file.
- The JSON answers of index, status, check and backfill gain one optional field. The doctor gains one advice code.
- `search-module` is defined by the open change `search-door`; this change adds to it.
