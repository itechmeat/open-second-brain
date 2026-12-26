# captured-words Specification

## Purpose

Which text of a session counts as the person's own words when signals are taken from it.

## Requirements

### Requirement: Only the person's words are mined

Session import, live capture, the capture of an interrupted session and the handoff note SHALL take from a user turn only the text the person wrote. A user turn that the host or a model wrote, or that opened a delegated agent's work, SHALL give no fact, no marker, no mention and no line of the handoff note.

#### Scenario: A reminder beside typed text

- **WHEN** a turn holds "fix the port" and after it, on a new line, a reminder block of the host with a link
- **THEN** the typed text is mined and the link becomes no fact

#### Scenario: The person types the same link

- **WHEN** the person types that link in the turn
- **THEN** it becomes a fact

#### Scenario: A background task's notification

- **WHEN** the host sends the notification of a finished background task as a prompt, live or in a transcript
- **THEN** nothing in it is stored as a fact, marker or mention

#### Scenario: The brief of a delegated agent

- **WHEN** an imported transcript holds the brief a session wrote for its delegated agent
- **THEN** the brief gives no fact and no marker

#### Scenario: The arguments of a command

- **WHEN** the person runs a slash command with typed arguments that hold a link
- **THEN** the link is mined and the command's name and expansion are not

### Requirement: A host block is recognised by its place

A host block SHALL count only when its opening tag starts a line or stands right behind another host block, and SHALL be removed with its content. A block that is not closed SHALL be removed to the end of the text. A turn without a host block SHALL be mined as before, apart from credentials, one-time codes and login links, which SHALL be hidden before a turn is mined. Removing the blocks twice SHALL give the same text as removing them once.

#### Scenario: A tag in a sentence

- **WHEN** the person writes a sentence that names such a tag in its middle
- **THEN** the whole sentence is mined

#### Scenario: A recalled note that was cut

- **WHEN** a turn holds "use tabs" and after it the opening of a recall block with a note, without a closing tag
- **THEN** "use tabs" is mined and nothing of the note is

#### Scenario: Pasted text

- **WHEN** the person pastes text into the prompt
- **THEN** it is mined as before

### Requirement: The capture boundary sees the whole turn

The capture boundary SHALL judge a turn as it was received, before any block is removed.

#### Scenario: A pattern in a host block

- **WHEN** a suppression pattern matches only text inside a host block of a turn
- **THEN** the turn is suppressed as before
