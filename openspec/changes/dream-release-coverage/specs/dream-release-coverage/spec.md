# Spec Delta

## ADDED Requirements

### Requirement: A release names coverage it could read

The dream owner's device SHALL write a release only when it read its own coverage whole. A file of that coverage it cannot read, or a record of it whose body has not arrived, SHALL refuse the release with nothing written, naming the file or stream and the way out.

#### Scenario: The owner gives the role up

- **WHEN** a covered day is on a damaged line and the owner runs `o2b dream owner --release` or the tool's `release`
- **THEN** the release is refused, the refusal names the file, and this device stays the owner

#### Scenario: Another device asked for the role

- **WHEN** a request is pending and the owner's device cannot read its coverage
- **THEN** the request stays pending, and the owner status and the doctor say why
- **AND** the first look after the file is whole releases the role with the last covered day

#### Scenario: The role is taken by force

- **WHEN** another device runs `o2b dream owner --here --force`
- **THEN** it becomes the owner without a release, as before

#### Scenario: Nothing was covered yet

- **WHEN** the owner has covered no window and gives the role up
- **THEN** the release is written and names no window

### Requirement: A stopped brain is not written by a pass

A live dream pass, a staged route that writes and a dream step that writes SHALL be refused before their first write while the vault is frozen, or while a store migration of it, the rollback or the removal of its legacy tree holds this machine. The vault and the store SHALL stay as they were, except that a freeze records the refusal in the log.

#### Scenario: Each entry on a stopped brain

- **WHEN** `o2b dream run`, `o2b brain dream` or `brain_dream` with a run, a stage or a writing step is called on a brain served from its files or from the store
- **THEN** the call is refused with the reason and no other file or record of the brain changes

#### Scenario: Accepted work waits

- **WHEN** the queue holds an accepted answer and a pass is refused
- **THEN** the answer stays accepted, and the first pass after the stop is lifted applies it
