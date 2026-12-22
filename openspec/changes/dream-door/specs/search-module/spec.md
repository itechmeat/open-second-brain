# Spec Delta

## MODIFIED Requirements

### Requirement: Every search operation is a member of one group

`openSearch()` SHALL return a handle with the method `groups` and one method for each of its 28 groups. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. A member SHALL be in one of the first 26 groups. The group `migrationReads` is a read group: it SHALL repeat the bindings `estimateIndexBuild`, `SEARCHABLE_STORE_STREAMS` and `isWriterLockHeld`, and its method SHALL import `index-estimate.ts`, `brain-store/constants.ts` and `store/writer-lock.ts` alone. The group `correctionReads` is a read group too: it SHALL repeat the binding `chainVerdict`, and its method SHALL import `correction-coupling.ts` alone. The door SHALL export the types `SearchMigrationReadsGroup` and `SearchCorrectionReadsGroup`. Opening the handle SHALL load no file and hold no state.

#### Scenario: A group is loaded

- **WHEN** a group method resolves in a fresh process
- **THEN** its members are the pinned names, each identical to the export of its file

#### Scenario: A synchronous helper

- **WHEN** a helper below a command needs members of a group
- **THEN** its parameter type names those members only, and no caller hands over a whole group

#### Scenario: The state move asks for the writer lock

- **WHEN** the group `migrationReads` resolves in a fresh process
- **THEN** the indexer, the pipeline and the index repair are not loaded for it

#### Scenario: The daily pass follows a chain of corrections

- **WHEN** the group `correctionReads` resolves in a fresh process
- **THEN** the query pipeline and the index are not loaded for it, and `chainVerdict` is identical to the export of its file
