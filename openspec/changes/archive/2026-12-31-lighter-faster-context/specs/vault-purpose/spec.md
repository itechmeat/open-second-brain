# Spec Delta

## MODIFIED Requirements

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
