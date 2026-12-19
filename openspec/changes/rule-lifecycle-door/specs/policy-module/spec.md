# Spec Delta

## MODIFIED Requirements

### Requirement: The door preserves demand points

The door SHALL expose only its pinned values and whole-statement types: synchronous safeguard operations, the protection target names, the lessons defaults and the lessons promotion scopes key from a leaf with no imports, and a synchronous `openPolicy` whose handle has seven independently loaded groups and `close()`. A group SHALL expose only the listed members. Loading the door SHALL read and write nothing; opening a handle or loading a group SHALL resolve no store, writing agent or device.

#### Scenario: Session discovery needs only the operation name

- **WHEN** discovery imports `OPERATION` through the door
- **THEN** the import loads no settings writer, permission ledger, freeze writer, protection implementation or vault walker

#### Scenario: A permission table is requested

- **WHEN** a caller opens the permissions group for a dry run
- **THEN** the caller can load and resolve the document without opening the ledger group or publishing a record

#### Scenario: An unknown protection target on a machine without a vault

- **WHEN** `brain protect` or `brain unprotect` receives an unknown target and no vault is configured
- **THEN** the command reports the unknown target with the supported targets, as before, without resolving a vault or opening a handle

#### Scenario: Lesson promotion takes its defaults

- **WHEN** a file of `core/rules` imports the lessons defaults and the lessons promotion scopes key through the door
- **THEN** each binding is the one `policy/blocks/lessons.ts` re-exports from its leaf, the door test lists every added name, and every load point that loaded the door gains that leaf and no other file
