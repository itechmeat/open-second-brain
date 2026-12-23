# Module `core/claims`

The domain module of Open Second Brain that owns claims, entities and their vocabulary: the claim ledger and its derived truth state and graph, entity pages with the person nickname map and learned lexicon, labels and attributes in note frontmatter, schema packs with their mutation audit, and tension, dead-end and design-note records. It is used through its door, `src/core/claims/index.ts`. The door exports `openClaims()` and the types; every operation is a member of one of the 27 groups of the claims handle, loaded with its own files at the point of use, and the groups with their files are pinned in `tests/helpers/claims-groups.ts`, to which `tests/contract/claims-door.test.ts` and `tests/contract/claims-loads.test.ts` hold the opener. The promises below are tested through that door in `tests/contract/claims-promises.test.ts` and `tests/contract/claims-promises-writes.test.ts`, with the route and census checks beside them.

No name a kernel door declares is an export of this door or a member of a group. `readLabels` and `normalizeSchemaToken` are imported from `core/text`, and `SCHEMA_VOCAB_CATEGORIES`, `isKnownSchemaToken` and type `BrainSchemaVocabulary` from `core/paths`. `schema-vocab.ts`, a file that only forwards the schema vocabulary of the two kernels, stays for its recorded importers outside the module; no file of the module imports it. The pure facts that left the claims module now lie in the kernel and are imported from the kernel door that declares them, never through this door. `core/paths` declares the lifecycle state vocabulary with the tombstone predicate (`LIFECYCLE_STATUS_KEY`, `LIFECYCLE_STATUS_KEY_NORMALIZED`, `TOMBSTONED_AT_KEY`, `TOMBSTONE_REASON_KEY`, `isTombstoned`, `readLifecycleState`, type `LifecycleState`), the chain walk, the serve-with-correction verdict (`chainVerdict`, `couplingVerdict`, types `ChainResolution`, `CouplingInput`, `CouplingVerdict`), the owner check of a preference (`preferenceOwner`, `isPreferenceVisible`) and the validity window. `core/text` declares the contamination marker, the provenance level with the trust ordering (`provenanceLevelOf`, `sortByProvenanceTrust`) and the topic key with its quote folds. Removing these names from the door, including `preferenceOwner` and `isPreferenceVisible` that it exported before, is a contract change: every importer takes them from `core/paths` or `core/text`.

Four of the groups are read groups that repeat members over fewer files: `entityReads` for a search, `upkeepScan` for a hygiene scan, `upkeepReads` for the application of a plan and the lane, and `diagnosticReads` for the checks of a brain. Each member is the identical binding of the group that owns it.

The frontmatter tier model (the tier values, the built-in tier map and the field tier resolution) is lowered into `core/paths`, whose door exports it; the claims door no longer exports those names.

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
