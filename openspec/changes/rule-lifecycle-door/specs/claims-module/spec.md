# Spec Delta

## ADDED Requirements

### Requirement: The claims door exposes the lifecycle reads

The door of `core/claims` SHALL export the contamination marker predicate `hasEntityContaminationMarker` from the file that declares it. It SHALL export the lifecycle-state vocabulary and chain walk from `truth/memory-lifecycle-state.ts` by name and as whole type statements.

#### Scenario: The door inventory is checked

- **WHEN** the values and whole-statement types of the claims door are compared with its pinned inventory
- **THEN** the eleven values and four whole types of the lifecycle state file and the marker predicate are present, and no private cache hook is exported
