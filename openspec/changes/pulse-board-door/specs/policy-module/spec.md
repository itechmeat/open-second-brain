# Spec Delta

## ADDED Requirements

### Requirement: The policy handle has a group for settings writes bound to a store

The policy handle SHALL have the further group `boardSettings`, which holds `setBrainSetting`, `unsetBrainSetting`, `writeStoreSettingEntries`, `storeSettingEntriesPrivate` and `BrainSettingError`, and no raw commit. Its writers SHALL take the whole write context, the store included, and SHALL write to that store only. The door SHALL export its type `PolicyBoardSettingsGroup`. Every member the handle had before SHALL stay in its group.

#### Scenario: The configuration changes before the write

- **WHEN** a caller passes the store it read and the configuration names another store by the time of the write
- **THEN** the record is in the store that was passed, and the other store gets nothing

#### Scenario: The same bindings

- **WHEN** the door test compares the group with the files that declare its names
- **THEN** each member behaves as that file's function, and `BrainSettingError` is the same class

#### Scenario: An agent writes an entry only the operator may write

- **WHEN** `writeStoreSettingEntries` is called with agent authority for an operator-only setting
- **THEN** it is refused with the code `operator_only_setting`, and the store gets no record

#### Scenario: A private verdict

- **WHEN** a value whose privacy verdict is private is written through the group
- **THEN** it is refused with the code `private_setting_value`, and no partition gets a record

#### Scenario: The handle is closed

- **WHEN** a function of the group is called after `close()`
- **THEN** it is refused as every member of the handle is
