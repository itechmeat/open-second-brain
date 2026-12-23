# Spec Delta

## ADDED Requirements

### Requirement: The door offers the format names and the record checks

The door of the engine SHALL export the 28 names of the store format that the engine reads and the checks of a record body, each as the binding its file declares. `src/core/store/constants.ts` SHALL import nothing from the engine. The older record file SHALL take the checks from the door, and no second copy of a body, depth, blob or label check SHALL remain.

#### Scenario: The older checks and the engine's

- **WHEN** the recorded vectors run: body text, checksum, depth at and past the limit, blob references and labels
- **THEN** the engine gives the result that the older copy gave for each vector

#### Scenario: A record with a minted id

- **WHEN** a writer builds a record without an id and one of its fields is refused
- **THEN** no id is minted, and an id the caller gives is used as it is

#### Scenario: A hook that needs a setting key

- **WHEN** a load point takes only setting keys from `core/store/constants.ts`
- **THEN** its load set holds no file of the engine
