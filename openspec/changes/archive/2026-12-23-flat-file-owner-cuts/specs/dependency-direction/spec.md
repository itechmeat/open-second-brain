# Spec Delta

## ADDED Requirements

### Requirement: Placing a file adds no closing import

When a file of a flat root gets an owner, no import SHALL newly run against the catalogue order inside a cycle of planned modules, and no planned module SHALL join a cycle. An import that would do so SHALL be removed before the owner is recorded, by handing over a required input, by lowering a fact or by splitting a file by subject. It SHALL NOT be recorded instead.

#### Scenario: A cut is taken back

- **WHEN** one removed import returns once the owners are recorded
- **THEN** the test of module cycles fails and names the importer and its target

#### Scenario: The snapshot inventory

- **WHEN** the code that lists the files of a snapshot is looked up
- **THEN** it lies in the unit of snapshots, beside the rule for transient files it reads

#### Scenario: The code of a refused destination

- **WHEN** the diagnostic code of the write binding is missing from the registry
- **THEN** loading the binding fails with the same message as before

### Requirement: A handed-over input cannot be forgotten

An input that a cut hands over SHALL be required in its type, and `undefined` SHALL be refused by the name of the input before any write. A value that was read on one branch only SHALL be handed over as a reader and read on that branch only. "No device id" SHALL be the explicit answer `null`, and an empty string SHALL be refused.

#### Scenario: A device without an id

- **WHEN** the reader answers `null` on a machine that writes to the store only
- **THEN** the record gets the name without a device tag, as before

#### Scenario: A caller that forgets the reader

- **WHEN** a signal is written, or a write session is opened, without the reader
- **THEN** the call is refused by the name of the input, with a vault or without one, and nothing is written

#### Scenario: A vault that still holds files

- **WHEN** a signal is written where records are files
- **THEN** the reader is not called

#### Scenario: An upgrade without the settings file of a new vault

- **WHEN** an upgrade is planned, or runs without a plan, and the caller left that text out
- **THEN** it is refused by the name of the input and nothing is written

### Requirement: An event trace states its visibility rule

The operation that reads event traces SHALL take the visibility rule as a required input. The command `o2b brain event-trace` SHALL state the unfiltered rule by name, and the tool SHALL state the rule of its caller. The answers of both SHALL stay as they were.

#### Scenario: The command and a hidden page

- **WHEN** the command reads a day whose event names a page an owner scope hides
- **THEN** its output has the bytes it had before the cut, the event included

#### Scenario: The tool and a hidden page

- **WHEN** the tool reads the same day for a caller who may not read that page
- **THEN** the event is left out as before, and nothing names the page

#### Scenario: A caller without a rule

- **WHEN** the operation is called without the rule
- **THEN** it is refused by the name of the input and no log is read
