# Module `core/search`

The domain module of Open Second Brain that indexes a vault and the memory records of its store, keeps that index current, and ranks what it finds: keyword and semantic lanes, link expansion, reranking, evidence, recall feedback and recall measures. It is used through its door, `src/core/search/index.ts`. The door exports `openSearch()`, the types, and the twelve values a table or a schema of another module reads while its file loads; every other operation is a member of one of the 49 groups of the search handle, loaded with its own files at the point of use. The groups with their files are pinned in `tests/helpers/search-groups.ts`, to which `tests/contract/search-door.test.ts` and `tests/contract/search-loads.test.ts` hold the opener. The promises below are tested through that door in `tests/contract/search-promises.test.ts`, and the routes of the commands and tools in `tests/cli/search-routes.test.ts` and `tests/mcp/search-routes.test.ts`.

The group `diagnostics` is a read group for the checks of a brain: the sunset surveys, the counts of chunks and vectors, the entity extraction, the freshness state and the endpoint check, each the identical binding its file declares. The group `migrationReads` is that of the store migration: the estimate of the index and the streams that become documents. The group `writerLock` is that of a state move: the check for a writer at work.

The group `annotations` lists what the notes carry beside their text: the frontmatter keys and values a search can filter by, each with the number of notes, and the HTML comments with path and line. The count of a value equals the notes a search filtered by it admits. Below local reach a value inside a private region of the frontmatter is neither listed nor counted. Records of the brain store are not listed.

`SearchOptions.details` asks for the section and the dates of each hit. The command line and `brain_search` set it, the hooks do not. Both are worked out from the stored chunks and the front matter, without a change of the index. Below local reach a page with a private region gives only the dates its front matter states outside the regions, and the time of its file as `filed` when no `created_at` stands there.

The date range of a search is applied before the caller's own filters, so what it says about a page passes `admitOutsideRange` first. `SearchOutcome.beforeWindow` holds the notes from before the start. Answers with a window are not cached.

The pinned note of a project is shown only while it is the one in force, judged by the clock at the time of the search. `SearchOptions.withoutPinnedNotes` leaves the notes of every project out; a caller that searches without having been asked for a text sets it. An answer is not cached when a store record could not be read while it was judged, or when a note ends within the time the answer would be kept.

`prepareQueryEmbed` is the one gate before a query is embedded. It chooses the part of a long query that is sent, and the cache key of such a query says so, so an answer of an older rule is not served.

The walk over the vault reports a path that is there and cannot be read. Only a path proven gone removes its notes from the index, and a rebuild that would lose notes it could not read is refused with `INDEX_SOURCE_UNREADABLE` unless the caller accepts the loss.

A caller supplies a resolved search configuration. The resolver takes the operations it needs from its caller, the reading of the device id and the vault scope always, the custody of secrets and the decision model only when the configuration needs them, and the resolved configuration carries them on. A function refuses a value without a member it reads with a `MissingOperationError` that names the member, before it reads or writes a vault, an index or a store. A failure of any other kind that a search absorbs stays absorbed. The start of a background build comes from the caller.

Indexing and searching write no note. The index can be deleted and built again from the vault and the store; feedback events are the only input of the learned weights, which are folded again from them.

## State

The module keeps the search index of a vault with its lock, its parked and staging copies and the progress of a build; the recall feedback, the learned weights, the access events and the tuned parameters; the session focus; the freshness state of the index; and the ledger of query demand. The vault, the memory records and the secrets belong to the modules called.

## Promises

1. Ranking is deterministic: two searches over the same index with the same configuration, query and instant return the same paths in the same order with the same scores.
2. Indexing an unchanged vault changes nothing: a second run leaves every stored link as it was and skips the link resolution pass, and the next run after an edit indexes it.
3. Results stay within the visibility of the caller: a page that carries a visibility tag is returned only when the scope of the request holds that tag, and a page without one is returned in every scope.
4. A missing semantic lane is reported: a search that wants the lane and cannot have it answers from the keyword lane with a degradation warning, and a keyword search by choice carries none.
5. An index has one writer: a second writer is refused with the index-locked error while the first is open and succeeds after it closes, and writers on the indexes of different vaults coexist.
6. Vaults do not affect each other: indexing, searches, feedback, catch-up and status reads of one vault change nothing reported for or written into another vault in the same process.

## Exceptions

- S1 the open writers closed when the process ends (`openWriters` in `store-exit.ts`, keyed by the index): until the search handle that composition opens per vault holds it
- S1 the writer leases of this process (`liveLeases` in `store/writer-lock.ts`, keyed by the lock directory): until the search handle that composition opens per vault holds it
- S1 the warnings given about a busy switch of the journal (`busySwitchWarned` in `store/lifecycle.ts`, keyed by the index path): until the search handle that composition opens per vault holds it
- S1 the catch-up states (`states` in `brain-store/catch-up.ts`, keyed by the index path): until the search handle that composition opens per vault holds it
- S1 the visible heads of a store (`visibilityCache` in `brain-store/catch-up.ts`, keyed by the store root): until the search handle that composition opens per vault holds it
- S1 the builds served from a staging file (`servedBuilds` in `pipeline/store-open.ts`, keyed by the open index): until the search handle that composition opens per vault holds it
- S1 the build starts in flight (`startingBuilds` in `pipeline/store-open.ts`, keyed by the index path, vault, store and the settings of a build): until the search handle that composition opens per vault holds it
- S1 the counts of notes behind the index (`behindMemo` in `search.ts`, keyed by the digest of the index path): until the search handle that composition opens per vault holds it
- S1 the stamps of the refreshed learned weights (`REFRESHED` in `feedback.ts`, keyed by the path of the weights file): until the search handle that composition opens per vault holds it
