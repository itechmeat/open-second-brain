# Spec Delta

## MODIFIED Requirements

### Requirement: The door preserves demand points

The door SHALL expose only the named values and whole-statement types of the design. It SHALL provide synchronous safeguard operations, the protection target names and a synchronous `openPolicy` returning a handle with ten independently loaded operation groups and `close()`. A group SHALL expose only the listed members. Loading the door SHALL perform no policy read or write. Opening a handle or loading a group SHALL resolve no store, writing agent or device.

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

### Requirement: The policy handle has a read group for the settings import

The policy handle SHALL have the further group `settingsImport`, which holds `brainConfigKey`, `brainKeyHome`, `BRAIN_YAML_KEYS`, `PERMISSIONS_DOCUMENT_REL`, `PERMISSIONS_DOCUMENT_SETTING`, `storedPermissionsText`, `legacyPermissionsConflict` and `DEFAULT_BRAIN_CONFIG`. The door SHALL export its type `PolicySettingsImportGroup`. Every member the handle had before SHALL stay in its group.

#### Scenario: A migration imports the settings

- **WHEN** a caller loads the group `settingsImport` in a fresh process
- **THEN** its method imports `settings-keys.ts`, `defaults.ts` and, under `permissions/`, `document.ts`, `document-source.ts` and `legacy-conflict.ts` alone, and the settings writer and the freeze writer are not loaded for it

#### Scenario: A repeated member

- **WHEN** the groups `settings` and `settingsImport` resolve
- **THEN** `DEFAULT_BRAIN_CONFIG` is the same binding in both

#### Scenario: The handle is closed

- **WHEN** a function of the group is called after `close()`
- **THEN** it is refused as every member of the handle is
