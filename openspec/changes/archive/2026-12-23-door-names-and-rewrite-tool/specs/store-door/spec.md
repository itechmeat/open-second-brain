# Spec Delta

## ADDED Requirements

### Requirement: The door offers the format names and the record checks

The door of the engine SHALL export the 26 names of the store format that the engine reads and the checks of a record, each as the binding its file declares. The older record file SHALL take the checks from the door, and no second copy of a body, depth, blob, label or kind check SHALL remain.

#### Scenario: The older checks and the engine's

- **WHEN** the recorded vectors run: body text, checksum, depth at and past the limit, blob references and labels
- **THEN** the engine gives the result that the older copy gave for each vector

#### Scenario: A record with a minted id

- **WHEN** a writer builds a record without an id and one of its fields is refused
- **THEN** no id is minted, and an id the caller gives is used as it is
