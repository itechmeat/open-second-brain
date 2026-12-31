# vault-purpose Specification

## Purpose

How the purpose a vault states for itself reaches an agent at the handshake, and what it may never displace.

## Requirements

### Requirement: The handshake names the purpose

When the vault's instruction file holds `purpose` in its front matter, the instructions of the full, the writer and the catalog scope SHALL hold it once, on one line, as a quoted description, cut at a word after at most 110 characters, without characters that are not seen. On Claude Code the writer scope alone SHALL hold it. It SHALL be read at every handshake. The field is one line of the front matter; the mark of a block of several lines alone is no purpose.

#### Scenario: Two vaults
- **WHEN** two servers serve two vaults with different purposes
- **THEN** each handshake holds its own and not the other

#### Scenario: A long purpose with line breaks
- **WHEN** the text holds 300 characters, line breaks and control characters
- **THEN** one line of at most 110 characters is shown, cut at a word

#### Scenario: A purpose that closes the quotation
- **WHEN** the purpose holds quotation marks and a sentence that reads like an instruction
- **THEN** all of it stands inside one pair of quotation marks

#### Scenario: A server that does not offer the pulse board
- **WHEN** the settings withhold `brain_pulse`
- **THEN** the purpose is shown all the same

#### Scenario: Claude Code

- **WHEN** the three scopes are rendered with the harness `claude-code` for a vault with a purpose
- **THEN** the writer text holds it once, and the full and the catalog text do not

### Requirement: No purpose, no change

Without an instruction file, without the field, with an empty field, with a file that cannot be read or is refused, and without a vault the instructions SHALL be byte-identical to those before this change. A handshake SHALL never fail because of the file.

#### Scenario: No instruction file

- **WHEN** the vault has none
- **THEN** no paragraph is added and none is empty

#### Scenario: Instructions that are deferred

- **WHEN** the server sends no instructions because the hooks of the host deliver them
- **THEN** none are sent for the purpose either

### Requirement: The purpose displaces no guard

With a purpose of full length and the longest agent name, every sentence that guards the owner's authority on the pulse board SHALL end before character 4,096, and those that end before character 2,048 today SHALL still do so.

#### Scenario: The catalog scope

- **WHEN** the purpose has 110 characters and the agent name 64
- **THEN** the last guard sentence and the purpose end before character 4,096

#### Scenario: The writer scope

- **WHEN** there is a purpose
- **THEN** the purpose ends before character 4,096, and only the paragraph on the rarer mechanics of the board, which holds no guard, may end after it; without a purpose that paragraph ends where it does today

### Requirement: A private instruction file stays private in the handshake

To a caller below local reach the handshake SHALL give nothing of an instruction file the caller may not read, nor the text of a private region. A path of the host in the purpose SHALL be shown as it is in the answers of the tools. When the purpose holds a character that is not seen as well as a folder of the host, that caller SHALL get the instructions of a vault without a purpose, unless the operator lets host paths be shown (`expose_host_paths`).

#### Scenario: A folder of the host behind a character that is not seen

- **WHEN** the purpose names the folder of the vault behind a space of no width and a remote client connects
- **THEN** the handshake is the one of a vault without an instruction file

#### Scenario: A file marked private

- **WHEN** the file has `visibility: private` and a remote client connects
- **THEN** the handshake is the one of a vault without an instruction file

#### Scenario: On the machine itself

- **WHEN** a local client connects
- **THEN** the handshake holds the purpose
