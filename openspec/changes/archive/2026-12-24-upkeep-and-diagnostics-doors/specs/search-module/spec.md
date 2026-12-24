# Spec Delta

## ADDED Requirements

### Requirement: The place of the index is a fact of storage

The functions that locate the search index SHALL be declared in `src/core/store/index-location.ts`. The files `src/core/search/paths.ts` and `src/core/search/brain-store/location.ts` SHALL be gone, with no forwarding file. For every combination of vault, store, override and unreadable store the place SHALL be the one of the base.

#### Scenario: The table of places

- **WHEN** each combination is resolved on temporary stores
- **THEN** the path or the refusal equals the one of the base

#### Scenario: The storage report

- **WHEN** `o2b brain storage` runs
- **THEN** no file of the search module is loaded

### Requirement: The search handle has a group for diagnostics

The search handle SHALL have the further group `diagnostics`, which holds the configuration reader, the sunset surveys, the rerank registry, the chunk and vector counts, the exclusion of held chunks, the summary of the recall telemetry, the entity extraction, the freshness reader and the endpoint check. It SHALL load only files a pass of the doctor loads on the base. Every member the handle had before SHALL stay in its group.

#### Scenario: A pass of the doctor

- **WHEN** `o2b brain doctor` opens the group
- **THEN** the traced total is not above the base
