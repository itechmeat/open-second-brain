# dream-release-coverage Specification

## Purpose

State when the device that owns the dream may release its role, what the next owner waits for, and that a refused or stopped pass leaves no trace.

## Requirements

### Requirement: A release names coverage it could read

The dream owner's device SHALL write a release only when no line of its coverage that it cannot read may name a later window than the ones it read. Such a line is cut short, damaged, set aside by the operator, or a coverage record whose body has not arrived. The refusal SHALL write nothing and name the file or stream and the way out. A line that names another kind of record, and a line before a coverage record of the same device that can be read, SHALL refuse nothing.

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

#### Scenario: The refusal ends

- **WHEN** the owner covers one more window after the line that cannot be read
- **THEN** the next release is written and names that window

#### Scenario: A body arrives while the release looks

- **WHEN** the body of the last coverage record arrives between two looks of one release
- **THEN** the release names that window or is refused, and never names an earlier one

#### Scenario: A plan body is missing

- **WHEN** the body of a window plan never arrives and every coverage record can be read
- **THEN** the release is written

#### Scenario: The role is handed on before the coverage arrived

- **WHEN** a device received the role through a release that names a window, holds no later coverage, and releases the role
- **THEN** its release names that same window
- **AND** a role taken by force names only what its device holds

#### Scenario: Nothing was covered yet

- **WHEN** the owner has covered no window and gives the role up
- **THEN** the release is written and names no window

### Requirement: The next owner waits for the named window

The device that becomes the owner after a release SHALL run no window until the window that release names, its admission and the shards it read are here, whether the release named that device or nobody. It SHALL NOT wait when it already covered a later window itself. A forced claim, also on the device that already is the owner, SHALL end the wait for what another device wrote.

#### Scenario: The role was released to nobody

- **WHEN** the owner gives the role up, and another device takes it before the last covered day arrived
- **THEN** its pass waits for sync and covers nothing
- **AND** once that day arrives, it starts at the day after it

#### Scenario: The previous owner is gone for good

- **WHEN** the waiting owner runs `o2b dream owner --here --force`
- **THEN** the next pass goes on from the windows this device holds
- **AND** the status says that windows of the previous owner may be missing

#### Scenario: The role is taken by force after a release to nobody

- **WHEN** a device runs `o2b dream owner --here --force` while a release left the brain without an owner
- **THEN** it becomes the owner and its next pass does not wait for the window that release names

#### Scenario: Force on a brain that never had an owner

- **WHEN** a device runs `o2b dream owner --here --force` on a brain that never had an owner
- **THEN** it becomes the owner by a plain claim, and the command says that nothing was forced

#### Scenario: The forced owner gives the role up

- **WHEN** a device that took the role by force releases it to nobody
- **THEN** the force ends with its ownership, and a missing private part of another device's admission is waited for again

### Requirement: A stopped brain is not written by a pass

A live dream pass, a staged route that writes, a dream step that writes and a change of the work queue SHALL be refused before their first write while the vault is frozen, or while a store migration of it, the rollback or the removal of its legacy tree holds this machine. With no vault, a migration of any vault of the machine SHALL refuse them. The vault and the store SHALL stay as they were, except that a freeze records the refusal in the log.

#### Scenario: Each entry on a stopped brain

- **WHEN** `o2b dream run`, `o2b brain dream` or `brain_dream` with a run, a stage or a writing step is called on a brain served from its files or from the store
- **THEN** the call is refused with the reason and no other file or record of the brain changes

#### Scenario: Accepted work waits

- **WHEN** the queue holds an accepted answer and a pass is refused
- **THEN** the answer stays accepted, and the first pass after the stop is lifted applies it

#### Scenario: The migration began while the pass waited

- **WHEN** a migration takes the machine between the owner check and the pass lock
- **THEN** the pass is refused under the lock, before its first write

### Requirement: A refused pass leaves no trace

A pass refused on a stopped brain SHALL NOT hand the owner role over, spend the one catch-up of a fresh claim, start a worker, or record a failed day. A refusal SHALL say that nothing was written only when that is true.

#### Scenario: The session check on a stopped brain

- **WHEN** a session starts while a migration holds the machine
- **THEN** no dream worker is started and no retry time is set
- **AND** the first check after the migration starts the worker

#### Scenario: A request waits on a stopped brain

- **WHEN** a request is pending and the owner's device looks at the role while the brain is stopped
- **THEN** the owner status and the doctor name the stop as the reason the request stays pending
- **AND** for a stop that does not end by itself they name what ends it
- **AND** `o2b dream owner --release` and `--here --force`, the explicit moves, still move the role

#### Scenario: The migration began between a staged pass and its archive

- **WHEN** the pass of `o2b brain dream apply` is done and moving the bundle is refused
- **THEN** the error says that the bundle was applied and how to remove it, from the command and from the tool

#### Scenario: The role moved between a staged pass and its archive

- **WHEN** the pass of `o2b brain dream apply` is done and another device holds the role before the bundle is moved
- **THEN** the refusal keeps the code `dream_not_owner`, says that the bundle was applied and names the device to remove it on

#### Scenario: The migration began during the pass

- **WHEN** a pass has written records and is then stopped by a migration
- **THEN** the error says that what dream wrote before it stays
