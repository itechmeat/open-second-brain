# prompt-memory-switch Specification Delta

## Purpose

The one variable that keeps memory text out of the prompts of a process, and what stays in force beside it.

## ADDED Requirements

### Requirement: One variable keeps memory text out of the prompts of a process

With `OPEN_SECOND_BRAIN_PROMPT_MEMORY=deferred` in its environment, a process SHALL receive neither the memory text of a session start nor the handshake instructions, nor the text of any other lane that puts memory into a prompt, and its tool list SHALL be identical to the list without the variable. An absent variable, or any other value, SHALL change nothing. The value SHALL be read without regard to case or surrounding white space, and on a shared server per connection.

#### Scenario: Deferred
- **WHEN** a session starts and connects with the variable set to `deferred`
- **THEN** the start delivers no digest, topic, pinned context, pulse or board text, the answer to `initialize` has no instructions, and the tool list equals that of a session without the variable

#### Scenario: Another value
- **WHEN** the variable is set to `on`
- **THEN** the start text and the instructions are those of a session without the variable

#### Scenario: Two connections of one shared server
- **WHEN** one connection sets the variable and the other does not
- **THEN** only the first gets no instructions

### Requirement: Operator rules and maintenance stay

With the variable set, the owner's standing rules, the scoped rules and the line to an outdated session SHALL still be delivered, and the maintenance of a session start SHALL still run. Nothing SHALL be marked as shown that was not shown, and the recall state of the session SHALL be cleared as at any start.

#### Scenario: Standing rules
- **WHEN** a deferred session starts in a vault with standing rules
- **THEN** the start text holds the standing rules and nothing else of the vault

#### Scenario: The next ordinary start
- **WHEN** a dream digest is pending, a deferred session starts and then an ordinary one
- **THEN** the ordinary session is shown the digest
