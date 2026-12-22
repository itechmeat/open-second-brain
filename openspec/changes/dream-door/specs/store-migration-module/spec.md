# Spec Delta

## MODIFIED Requirements

### Requirement: Every value is a member of a group

`openStoreMigration()` SHALL return a handle with the method `groups` and one method for each of its 13 groups: `run`, `plan`, `rollback`, `removal`, `gate`, `worker`, `removalWorker`, `update`, `transition`, `relocation`, `state`, `report` and `laneRepair`. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. Opening the handle SHALL load no file and hold no state.

#### Scenario: A group is loaded

- **WHEN** a group method resolves in a fresh process
- **THEN** its members are the pinned names, each identical to the export of its file

## ADDED Requirements

### Requirement: The lane repair has a group

The group `laneRepair` SHALL hold `repairLaneEntryIds`, and its method SHALL import `lane-id-repair.ts` alone.

#### Scenario: A daily pass repairs lane ids

- **WHEN** a caller loads the group `laneRepair` in a fresh process
- **THEN** no file of a migration run, a rollback or a removal is loaded for it beyond the static closure of `lane-id-repair.ts`
