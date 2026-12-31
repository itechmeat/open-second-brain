# Spec Delta

## MODIFIED Requirements

### Requirement: The board is injected only at local reach

The board block, the dream digest's board questions and the board notices SHALL be injected only to a reader at local reach: at session start, which a local hook performs, and in the initialize instructions of a local transport, on Claude Code the writer server's. The initialize instructions of a transport below local reach SHALL hold no card, no question, trigger or warning about one and no digest announcement caused by one. A machine that holds no board SHALL inject nothing about it.

#### Scenario: A quiet card at session start
- **WHEN** a card of the project has a quiet question pending and a session starts in that project
- **THEN** the session-start notice names the pending board question as the digest notice does, once a day

#### Scenario: The initialize instructions of a remote transport
- **WHEN** a card has a quiet question pending and a client initializes a session over a transport below local reach
- **THEN** the instructions hold no digest announcement caused by it and nothing about the card

#### Scenario: The initialize instructions of a local transport
- **WHEN** the same card's question is pending and a client initializes a session over a local transport
- **THEN** the instructions announce the pending digest as session start does, on Claude Code those of the writer server alone
