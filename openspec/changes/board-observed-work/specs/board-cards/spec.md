## MODIFIED Requirements

### Requirement: Rules and undo are checked in the store

A rule record (expiry, corroboration, a validated routing answer, observed work) SHALL be applied only when its condition holds in the store, whoever wrote it; the expiry and quiet thresholds SHALL count from the card's last record. The rule of observed work SHALL close a card as done, only one it made that no other hand moved, and only with evidence (`board-observed-work`); no other rule SHALL. An undo SHALL be judged as the transition its effect causes, for the actor that writes it.

#### Scenario: An agent undoes its own cancellation

- **WHEN** an agent that cancelled a card with the user's words later undoes that cancellation without new words from the user
- **THEN** the undo is refused, because restoring the card is a reopen that needs the user's words

#### Scenario: A foreign record claims corroboration

- **WHEN** a record written by an old or foreign writer moves an Inbox card to To do naming the corroboration rule, while the card holds only one verified user quote
- **THEN** the record is refused and the card stays in Inbox
