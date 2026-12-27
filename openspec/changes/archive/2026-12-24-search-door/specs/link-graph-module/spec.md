# Spec Delta

## MODIFIED Requirements

### Requirement: The door is the only public entry

`src/core/brain/link-graph/index.ts` SHALL export exactly one value, the opener `openLinkGraph`, and types by whole type exports. The handle `openLinkGraph()` returns SHALL have the method `groups` and one method for each of its 16 groups. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. The 48 members SHALL each be in exactly one group.

#### Scenario: The inventory is checked

- **WHEN** the value exports, the type exports and the members of every group are compared with the pinned inventory
- **THEN** all names and source bindings match, no member is in two groups and `buildAliasIndex` is in none

#### Scenario: Two groups are loaded together

- **WHEN** `groups("backlinks", "mocAudit")` resolves
- **THEN** it holds the members of both groups, identical to those of each group

#### Scenario: The door costs two files

- **WHEN** the static value closure of the door is measured
- **THEN** it holds the door and the opener only, and no entry or hook holds them in its own closure

## ADDED Requirements

### Requirement: The link graph handle has a snapshot group

The handle `openLinkGraph()` returns SHALL have the group `snapshot`, with the members `getGraphSnapshot` and `degreeForPath`, each the identical binding its file declares. The synchronous stages of `core/search` SHALL take the members they read from their caller, and `planRead` and `searchReadOperations` SHALL load the group through the door at the point of use. The two recorded edges from `src/core/search/graph-prepass.ts` and `src/core/search/result-filters.ts` SHALL leave the baseline.

#### Scenario: The group is loaded

- **WHEN** the group `snapshot` resolves
- **THEN** it holds the two members and loads only the files pinned for it

#### Scenario: The recorded edges

- **WHEN** the baseline of the search files is read after part 1
- **THEN** it holds no edge to a file of the link graph
