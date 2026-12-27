# Spec Delta

## MODIFIED Requirements

### Requirement: The door preserves demand points

The door SHALL expose only the named values and whole-statement types of the design. It SHALL provide synchronous safeguard operations, the protection target names and a synchronous `openPolicy` returning a handle with nine independently loaded operation groups and `close()`. A group SHALL expose only the listed members. Loading the door SHALL perform no policy read or write. Opening a handle or loading a group SHALL resolve no store, writing agent or device.

#### Scenario: Session discovery needs only the operation name

- **WHEN** discovery imports `OPERATION` through the door
- **THEN** the import loads no settings writer, permission ledger, freeze writer, protection implementation or vault walker

#### Scenario: A permission table is requested

- **WHEN** a caller opens the permissions group for a dry run
- **THEN** the caller can load and resolve the document without opening the ledger group or publishing a record

#### Scenario: An unknown protection target on a machine without a vault

- **WHEN** `brain protect` or `brain unprotect` receives an unknown target and no vault is configured
- **THEN** the command reports the unknown target with the supported targets, as before, without resolving a vault or opening a handle

## ADDED Requirements

### Requirement: The policy handle has read groups for search

The policy handle SHALL have two further groups. `settingReads` SHALL hold `loadIntegrityConfigSafe`, `readBrainSettingsFromStore` and `readSettingsInStore`, the operation of `load.ts` that takes its vault and configuration path as arguments, and SHALL load `load.ts` and `settings-source.ts` only. `checkpoint` SHALL hold `throwIfAborted` and load no file beyond the door. The group `scope` SHALL also hold `admitToIndex`. Every member the handle had before SHALL stay in its group.

#### Scenario: A pack stamp reads settings

- **WHEN** a caller loads the group `settingReads` in a fresh process
- **THEN** no file of the settings writer, the permission ledger, the freeze or the protection is loaded

#### Scenario: The walk scope

- **WHEN** the group `scope` resolves
- **THEN** it holds `admitToIndex`, which calls the function `src/core/brain/policy/vault-scope/index-admission.ts` declares behind the closed-handle check of every member, and no hook or route loads a file it did not load on the base
