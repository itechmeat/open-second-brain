# Spec Delta

## ADDED Requirements

### Requirement: The paths door holds the settings of the task board

The `core/paths` door SHALL export the table of the board's settings, the default number of days a card waits in Inbox, and the type of a table row, each the binding of a file the module has already. Their values SHALL not change.

#### Scenario: The names

- **WHEN** the test of the kernel doors reads the `core/paths` door
- **THEN** it holds `BOARD_SETTINGS`, `BOARD_INBOX_EXPIRY_DAYS_DEFAULT` and the type `BoardSetting`

#### Scenario: The settings registry is built

- **WHEN** the setting names of the policy module and the settings tool load
- **THEN** each reads the table from the `core/paths` door, and no file of `core/board` is loaded for it

### Requirement: The paths door reads the head of a transcript

The `core/paths` door SHALL export the two readers of a transcript's first lines, which keep the present bounds of bytes and lines and the present refusal of a file that is not regular.

#### Scenario: A transcript is detected

- **WHEN** the sessions module detects the runtime of a transcript
- **THEN** it reads the head through the `core/paths` door, and its declaration names no file of `core/board` for that read

#### Scenario: A path that is no regular file

- **WHEN** the path names a pipe, a folder or a link the readers refuse today
- **THEN** each reader gives the answer it gave before

### Requirement: The paths door parses the further roots of transcripts

The `core/paths` door SHALL export the key of the further roots of Claude Code transcripts and the two functions that parse it from a machine configuration and an environment the caller read. Their answers, with the lines that name an ignored value, SHALL not change.

#### Scenario: The sessions module asks for the roots

- **WHEN** the scanners of the sessions module read the setting
- **THEN** they import the parser from the `core/paths` door, and the declaration of the module names no file of `core/board`

#### Scenario: A configuration that cannot be read

- **WHEN** the reader of the configuration throws
- **THEN** the answer holds the roots of the environment and one fixed line that repeats nothing of the file

### Requirement: The files door compares real paths

The `core/fs` door SHALL export `inVault`, `realPathOf`, `realPathKeyLookup` and `realPathResolver`, each declared in a file the module has already. Their answers SHALL not change, for a path that exists, for one that does not and for one that leaves the vault through a link.

#### Scenario: A link that leaves the vault

- **WHEN** `inVault` is asked about a path inside the vault whose real path lies outside
- **THEN** it answers as the guard of the rules module did on the base

#### Scenario: One declaration

- **WHEN** the rules module, the host facts and the task board use one of the four functions
- **THEN** each holds the identical binding
