## MODIFIED Requirements

### Requirement: Explicit sources are captured by default

With no setting changed, session-end next steps, an explicit user request the session did not finish and a promise the agent made SHALL become accepted cards in To do, and observed work a card (`board-observed-work`). Corrections, progress and waits SHALL change the card they name. Discovered work, review findings, "we should" talk and dates mentioned in passing SHALL reach Inbox only. Capture SHALL never come from a pattern applied to the words of a transcript.

#### Scenario: A new install

- **WHEN** an agent on a fresh install records two next steps at the end of a session
- **THEN** two cards are in To do with the session as their source

#### Scenario: No transcript pattern mints cards

- **WHEN** a session transcript contains "todo: rewrite the parser", no agent call records it and no work followed it
- **THEN** no card is created by any hook or session import

### Requirement: Capture works on hosts without hooks

The agent's calls SHALL work the same on hosts that load no hooks. Cards from observed work are an addition on hosts that load hooks and whose transcripts mark typed requests; the board SHALL name the known hosts seen that have none. Each supported host SHALL receive the board contract by the path it reads: the server's instructions and the skill, the Hermes system prompt block, the OpenClaw per-turn reminder. The board tool SHALL be offered on hosts whose plugins expose a fixed tool list.

#### Scenario: A host without hooks

- **WHEN** an agent on a host that loads no hooks records a next step
- **THEN** the card exists exactly as on a host with hooks

#### Scenario: The Hermes prompt

- **WHEN** the Hermes provider builds its system prompt block
- **THEN** the block holds the board contract, equal to the segment the server renders, and the provider's tool list holds the board tool
