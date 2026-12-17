# Spec Delta

## MODIFIED Requirements

### Requirement: Compatibility through relocation

A moved implementation SHALL retain its former API through the exact forwarding shim until the migration and retirement steps, and existing imports SHALL work without edits while the shim exists. Only pre-existing outside edges may be recorded at first declaration or shim creation. Once the migration change has removed the shim, its old path SHALL resolve nowhere. The change SHALL preserve the command and MCP surfaces, plugin surface, start-up behaviour, stored bytes and released-store access.

#### Scenario: A default remains available to existing callers

- **WHEN** an existing import calls `isoSecond()` through its old path while the shim exists, before the migration change lands
- **THEN** the call still uses the current instant and the paths door still requires an explicit instant for that format; after that change the old path is gone and the caller states the instant at the call site

#### Scenario: The shim is gone

- **WHEN** the migration change has landed and a file still names the old path of a shim of a kernel module
- **THEN** the import fails to resolve, the gate rejects a new import of that path as a breach of rule R4, and no file of the tree names the path

#### Scenario: A new consumer arrives

- **WHEN** a new test or source file reaches through a door or imports a shim
- **THEN** the change fails acceptance even if the first recording would have admitted the edge

#### Scenario: A move changes a wire value or stored byte

- **WHEN** the command or tool projection differs, a module fails on load, the recorded store differs or a released fixture loses an earlier record
- **THEN** the change fails against the unchanged compatibility evidence

## ADDED Requirements

### Requirement: A caller states the instant of a time operation

A file outside `core/paths` SHALL take the time operations from the paths door and SHALL state the instant of `isoSecondAt`, `isoDateAt`, `compactRunStampAt` and `relativeAgeAt` at the call site: the milliseconds of the `Date` it passed before, or `new Date().getTime()` where it passed none. The paths door SHALL keep the default-clock names private and SHALL gain no name. Each result SHALL equal the text the former operation gave at the same instant.

#### Scenario: A call that passed no instant

- **WHEN** a file called `isoSecond()` through the former shim path
- **THEN** it calls `isoSecondAt({ nowMs: new Date().getTime() })` through the paths door, under a frozen `Date` constructor both give the same text, and a test that replaces `Date.now` alone observes no new read

#### Scenario: A call that held its own instant

- **WHEN** a file called `relativeAge(stamp, now)` with a `Date` it computed
- **THEN** it calls `relativeAgeAt({ nowMs: now.getTime() }, stamp)`, and every stamp of the same operation takes the same instant as before

#### Scenario: The door stays as it is

- **WHEN** a caller requests `isoSecond`, `isoDate`, `compactRunStamp` or `relativeAge` from the paths door
- **THEN** the named import fails to type-check, and the public inventory of the kernel doors is unchanged

### Requirement: A name the door exports is taken from the door

A file that imported a name from an inner file of a kernel module or from a shim SHALL import the same binding from the door of the module that holds the file. No door SHALL export a name it did not export before this change, and no shim of a kernel module SHALL remain once its importers are rewritten.

#### Scenario: A digest importer

- **WHEN** a file imported `sha256Hex` from `src/core/integrity/digest.ts`
- **THEN** it imports `sha256Hex` from the `core/integrity` door, and the door's inventory test passes with its pinned table

#### Scenario: A stamp importer that takes a type

- **WHEN** a file imported `stampOfStats` and the type `FileStamp` through the `fs-stamp` shim
- **THEN** it imports both from the `core/fs` door, the value as a value and the type as a type, and `src/core/fs-stamp.ts` no longer exists

#### Scenario: A constant and a time name

- **WHEN** a file imported `MS_PER_DAY` and `compactRunStamp` through the time shim
- **THEN** it imports `MS_PER_DAY` and `compactRunStampAt` from the paths door in one statement and states the instant at the call

#### Scenario: The kernel door inventories

- **WHEN** `tests/contract/kernel-doors.test.ts`, `tests/contract/kernel-fs.test.ts`, `tests/contract/kernel-paths.test.ts` and `tests/contract/kernel-text-integrity.test.ts` run after the change
- **THEN** they pass with their pinned inventories and no name added
