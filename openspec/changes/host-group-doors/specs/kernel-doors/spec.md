# Spec Delta

## ADDED Requirements

### Requirement: The paths door holds the install vocabulary

The `core/paths` door SHALL export the bounds of the hook time limit, the tool profile names with their default, the default install settings, the version of the vault configuration schema and the formatter of the primary agent line. They SHALL lie in files the door loads already, and the policy module SHALL use the same bindings.

#### Scenario: No file is added

- **WHEN** the door is loaded before and after the change
- **THEN** it loads the same number of files

#### Scenario: One value

- **WHEN** the default install settings are read from policy and from the door
- **THEN** both are the same object

#### Scenario: An unsafe agent name

- **WHEN** a primary agent with a line break is formatted
- **THEN** it is refused with the same error as before

### Requirement: The paths door holds the checks of a secret reference

The `core/paths` door SHALL export the pure functions that recognise a secret reference, its name in the store and an invalid body, and the two errors of a closed secret store. No export SHALL read the store or an environment variable. Secret custody SHALL raise the same error classes.

#### Scenario: One class

- **WHEN** custody refuses because the store is locked
- **THEN** the error is an instance of the class of the `core/paths` door

#### Scenario: A reference is only recognised

- **WHEN** a value that refers to a stored secret is parsed
- **THEN** the name is returned and no file is read

### Requirement: The paths door names the state folder of the pulse board

The `core/paths` door SHALL export the name of the folder that holds the device-local state of the pulse board. The board and the pages SHALL use that one binding.

#### Scenario: One folder

- **WHEN** the board writes its snapshot and the page server its port
- **THEN** both files lie in the folder of that name
