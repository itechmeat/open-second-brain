# Module `core/claims`

The domain module of Open Second Brain that owns claims, entities and their vocabulary: the claim ledger and its derived truth state and graph, entity pages with the person nickname map and learned lexicon, labels and attributes in note frontmatter, schema packs with their mutation audit, and tension, dead-end and design-note records. It is used through its door, `src/core/claims/index.ts`; the promises below are tested through that door in `tests/contract/claims-promises.test.ts` and `tests/contract/claims-promises-writes.test.ts`, with the route and census checks beside them.

The door also exports, as contract additions for `core/rules`, the lifecycle state file's vocabulary (`LIFECYCLE_STATUS_KEY`, `LIFECYCLE_STATUS_KEY_NORMALIZED`, `TOMBSTONED_AT_KEY`, `TOMBSTONE_REASON_KEY`, `isTombstoned`, `readLifecycleState`, with the type `LifecycleState`), which this module declares. The kernel declares that vocabulary, the owner check of a preference and the serve-with-correction verdict in `core/paths`, and the provenance trust ordering in `core/text`; the door forwards them by name from `owner-scoped-facts.ts`, which re-exports them from those kernel doors, so it keeps those names. The pure facts the door no longer exports lie in the kernel: the contamination marker, the provenance level and the topic key with its quote folds in `core/text`, and the chain walk and the validity window in `core/paths`.

## State

The module keeps the claim ledger of a vault with its derived truth state and claim graph, entity pages with the person nickname map and the learned lexicon, labels and attributes in note frontmatter, schema packs with their mutation audit, and tension, dead-end and design-note records. The caller supplies an absolute vault root to every door function that reads the entity index, the person index, the lexicon or a note path. Signals, receipts and log events written belong to the modules called. Four module-level collections depend on a vault and are recorded below. The two known defects, both outside the promise domains and left to a product change, are the dependence of the truth state on input order for events that tie on the order key and the normalisation that is not idempotent when lowercasing yields a sequence that is not in NFC.

## Promises

1. The truth of a slot depends only on its events: for events of one slot that do not tie on the order key, every order gives the same truth state; consecutive assertions of one value differing only in case or spacing form one version.
2. Truth at an instant follows validity: it holds the claims that are not tombstoned and whose half-open validity interval contains that instant, the current truth equals the truth at now, and a superseded claim stays the truth for its own interval.
3. One entity per identity: names differing only in case, whitespace or quote variants resolve to one entity, a repeated upsert creates no second page, and normalisation is idempotent for names whose once-normalised form is in NFC.
4. Labels and attributes stay within the vocabulary: an assignment outside the declared vocabulary is refused with its documented error and leaves the note byte-identical, and an accepted assignment is returned by the next read.
5. Schema changes are previewed before they are written: a preview writes nothing, and applying the same mutations makes the active pack equal to the preview it returned.
6. Vaults do not affect each other: operations on one vault change nothing reported for or written into another vault in the same process, including answers served from a memo, which is bounded to 16 vaults.

## Exceptions

- S1 INDEX_CACHE of entities/index-builder.ts, keyed by the vault string: until the claims handle that composition opens per vault holds it
- S1 PERSON_DERIVED_CACHE of entities/registry.ts, keyed by the vault string: until the claims handle that composition opens per vault holds it
- S1 RESOLVE_CACHE of entities/lexicon.ts, keyed by the resolved vault root: until the claims handle that composition opens per vault holds it
- S1 identityTypeCache of entities/semantic-dedup.ts, keyed by the entity objects of one vault's index: until the claims handle that composition opens per vault holds it
