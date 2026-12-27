# Tasks: pulse-sentence-key

## 1. Tests first

- [x] 1.1 The table: keys follow the naming scheme, templates are unique and name exactly their values, every fixed change sentence of the board's words is rendered from it, every op names its keys and every key is named by an op (`tests/core/pulse/sentence-key.test.ts`).
- [x] 1.2 The per-op table on real changes: the handler, the queue and the document for the agent's and the owner's writes; the fold and the diff for 2.2.0 records, the seen mark, a move, a renumber, an archive record, a rename, an adoption, a retention and an agent's silence; the sample of the trigger test; the dispatcher for an old queue's adoption and silence it cannot name.
- [x] 1.3 A queue an earlier release wrote: a sentence in another language, an English one, a writer's own, a reachable entry, a change that carries the fields.
- [x] 1.4 The contract document lists exactly the keys of the table and the per-op table of the test.

## 2. Code

- [x] 2.1 `src/core/pulse/sentences.ts`: the table, the renderer, the op maps, the entry rule and the queue rule.
- [x] 2.2 `i18n.ts` renders every fixed change sentence from the table.
- [x] 2.3 The snapshot entries, the diff, the archive path, the queue reader, the dispatcher's delivery, the compaction and the sample carry the key, the values and the spoken summary.

## 3. Documentation

- [x] 3.1 `docs/brain-store.md` ("The sentence key"), `docs/mcp.md`, `src/core/store/FORMAT.md`, `CHANGELOG.md`.
