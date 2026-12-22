# Spec Delta

## ADDED Requirements

### Requirement: The link graph handle has a snapshot group

The handle `openLinkGraph()` returns SHALL have one further group, `snapshot`, with the members `getGraphSnapshot` and `degreeForPath`, each the identical binding its file declares. The files of `core/search` SHALL take both from their caller, and the two recorded edges from `src/core/search/graph-prepass.ts` and `src/core/search/result-filters.ts` SHALL leave the baseline.

#### Scenario: The group is loaded

- **WHEN** the group `snapshot` resolves
- **THEN** it holds the two members and loads only the files pinned for it

#### Scenario: The recorded edges

- **WHEN** the baseline of the search files is read after part 1
- **THEN** it holds no edge to a file of the link graph
