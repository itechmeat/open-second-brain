# Spec Delta

## ADDED Requirements

### Requirement: The lists cover every undeclared file

With the line `callers units` in `boundaries/recorded.txt`, the list of a caller SHALL also hold the files of undeclared units whose names the caller takes, and the gate SHALL refuse such a target that the list lacks. The first update SHALL record these files and that line, and SHALL NOT add a flat-root file.

#### Scenario: A new command reaches an unlisted file

- **WHEN** a command takes a name declared in a file of an undeclared unit that the list of `cli` does not hold
- **THEN** the gate fails and names the command, the file and the row that owns it

#### Scenario: A flat file slips into the recording

- **WHEN** the change that records the units also gives a command an unlisted flat-root file
- **THEN** the gate fails for the flat file

#### Scenario: A module is declared

- **WHEN** the unit of a listed file is declared as a module
- **THEN** the line ends, and the old imports past the new door are recorded one by one under D1

### Requirement: A listed file is succeeded by names

A line the base lacks SHALL be accepted as a successor only when its path did not exist in the base and each name the caller takes from it was declared in the base by a file on the list of that caller that is gone or no longer declares it. An import of the whole file SHALL need this for every name the file declares, and SHALL be refused when the file declares none. A shared file name, a shared owner or a plan SHALL NOT be enough.

#### Scenario: A file is deleted and an unrelated one added

- **WHEN** a change deletes a listed file and a command takes a name from a new file of another subject
- **THEN** the gate with the base fails and names the new file

#### Scenario: A flat file is cut into a unit

- **WHEN** a part of a listed flat-root file moves to a new file of an undeclared unit and a command follows it
- **THEN** the update lists the new file and the gate with the base passes

#### Scenario: A move under another name

- **WHEN** a listed file moves to a new path with another file name and declares the same names
- **THEN** the line follows without a plan

#### Scenario: A name that is new

- **WHEN** a command also takes from the new file a name no listed file declared
- **THEN** the gate with the base fails and names it

#### Scenario: The whole new file

- **WHEN** a tool imports the new file as a namespace and the file declares one name without an origin
- **THEN** the gate with the base fails

#### Scenario: A new file without a name

- **WHEN** a hook imports a new unlisted file only for what it does when it loads, and the file declares no name
- **THEN** the gate with the base fails and says that nothing shows its origin

### Requirement: A declaration records only what a caller took before

With a base that holds the line `callers units`, an entry of D1 that a declaration records for a caller SHALL be accepted only when the caller file is unchanged, when the edge inherits an entry of the base, or when the same caller file took the same names in the base from a file on its list that is the same file, is gone or no longer declares them. A caller file that is new or renamed SHALL count as new.

#### Scenario: A new import hidden in a declaration

- **WHEN** one change declares a module and a command starts to import an inner file of it that another command used before
- **THEN** the gate with the base fails and names the import

#### Scenario: A renamed command

- **WHEN** a declaring change also renames a command that imports an inner file of the module
- **THEN** the gate with the base fails and asks for the move in a change of its own

#### Scenario: A cut inside a declaring change

- **WHEN** a declaring change cuts a file and a command takes the same names from the new inner file
- **THEN** the entry is accepted

#### Scenario: A former shim

- **WHEN** a command took a name through a shim in the base and takes it from the inner file in the declaring change
- **THEN** the entry is accepted

### Requirement: A declaration can be reverted

A line the base lacks SHALL be accepted when the base held an entry under D1 or R4 of the same caller for that file, or when a change takes back the declaration of a module and the same caller files took the same names in the base, read as if the module had not been declared. A line that returns because the last import of a file was taken away earlier SHALL be refused.

#### Scenario: A declaration is taken back

- **WHEN** a change removes the declaration of a module and the commands that reached inside still do
- **THEN** their targets return to the lists and the gate with the base passes

#### Scenario: A caller that went through the door

- **WHEN** a change removes the declaration of a module whose door a command used, and the command takes the same names
- **THEN** the files that declare them return to the list and the gate with the base passes

#### Scenario: A new import hidden in a revert

- **WHEN** a change removes the declaration of a module, and a command also takes a name no command took before from a file of it for which the base held no entry of a command
- **THEN** the gate with the base fails and names it

#### Scenario: An import comes back

- **WHEN** a revert brings back an import whose line or entry the base has lost
- **THEN** the gate with the base fails and names it

### Requirement: A revert opens no other file

While a declaration is taken back, a file that existed in the base SHALL be accounted for only by names taken from that same file, and a file that declares no name only by itself. A change that also declares a module SHALL NOT count as taking a declaration back.

#### Scenario: A name moved into an existing file during a revert

- **WHEN** a change removes the declaration of a module, moves a name into another file that existed in the base and is on no list, and a command follows it
- **THEN** the gate with the base fails and names that file

#### Scenario: A module gets another path

- **WHEN** a change moves a declared module to another path and a command takes a name that left it from a new undeclared file
- **THEN** the gate with the base fails and names that file
