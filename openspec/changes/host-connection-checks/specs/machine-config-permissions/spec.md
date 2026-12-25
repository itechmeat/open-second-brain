# Spec Delta: machine-config-permissions

## Purpose

What the update, the doctor and the Hermes plugin do with the config file of the machine.

## ADDED Requirements

### Requirement: The report on config permissions is true

`o2b update` SHALL narrow a config file its owner has no permission to read when the owner runs it, and SHALL report an error when the file system kept the old mode or the caller cannot narrow the file. A dry run SHALL say that a real run would narrow it. `o2b doctor` SHALL print `chmod 600` only for a file the user owns, and SHALL pass when the file does not exist.

#### Scenario: The owner cannot read the file

- **WHEN** the config file has mode 0040 and its owner, who is not the superuser, runs the update
- **THEN** group and others have no permission afterwards, and the output says that the owner cannot read it and names `chmod 600`

#### Scenario: The mode does not take

- **WHEN** the file system accepts the change and keeps the old mode
- **THEN** the update reports an error that names the file system

#### Scenario: The file belongs to someone else

- **WHEN** another user owns the config file and others can read it
- **THEN** the doctor names the owner and prints no command, and the update reports an error

#### Scenario: The superuser and the file of someone else

- **WHEN** the superuser runs the doctor or the update and another user owns the config file
- **THEN** the doctor says that `o2b update` narrows it too, and the update narrows it when it can open it and reports an error when it cannot

#### Scenario: A dry run

- **WHEN** the config file has mode 0644 and `o2b update --dry-run` runs
- **THEN** the output says that a real run would narrow it, and the mode stays

### Requirement: A killed config write leaves nothing behind for long

The config writer of the Hermes plugin SHALL remove, at its next write, a temporary file of its own naming that is older than one hour, and SHALL leave every other file.

#### Scenario: A write was killed

- **WHEN** such a file is two hours old and a setting is written
- **THEN** the file is gone and the setting is saved

#### Scenario: A write is under way

- **WHEN** such a file is a minute old and a setting is written
- **THEN** the file stays
