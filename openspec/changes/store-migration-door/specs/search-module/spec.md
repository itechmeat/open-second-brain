# Spec Delta

## MODIFIED Requirements

### Requirement: Every search operation is a member of one group

`openSearch()` SHALL return a handle with the method `groups` and one method for each of its 28 groups. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. A member SHALL be in one of the first 26 groups. The groups `migrationReads` and `writerLock` are read groups. `migrationReads` SHALL repeat the bindings `estimateIndexBuild` and `SEARCHABLE_STORE_STREAMS`, and its method SHALL import `index-estimate.ts` and `brain-store/constants.ts` alone. `writerLock` SHALL repeat the binding `isWriterLockHeld`, and its method SHALL import `store/writer-lock.ts` alone. The door SHALL export the types `SearchMigrationReadsGroup` and `SearchWriterLockGroup`. Opening the handle SHALL load no file and hold no state.

#### Scenario: A group is loaded

- **WHEN** a group method resolves in a fresh process
- **THEN** its members are the pinned names, each identical to the export of its file

#### Scenario: A synchronous helper

- **WHEN** a helper below a command needs members of a group
- **THEN** its parameter type names those members only, and no caller hands over a whole group

#### Scenario: The state move asks for the writer lock

- **WHEN** the group `writerLock` resolves in a fresh process
- **THEN** the indexer, the pipeline, the index repair and the index estimate are not loaded for it
