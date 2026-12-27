# pulse-board Specification Delta

## ADDED Requirements

### Requirement: The board has no language

The pulse board SHALL have no language of its own: no answer or refusal of `brain_pulse`, no session block, reminder or page SHALL name one, and no text SHALL be refused for its language or its script. Its fixed words SHALL be English; every other text is what an agent wrote. One instruction, fixed English text naming no language, SHALL be told once wherever the pulse rules are told: every text on the board is written in the language the agent speaks with the user, or one the user asks for.

#### Scenario: A spoken text in another script
- **WHEN** an agent writes a change whose `spoken_text` is in letters outside the Latin script (an alphabet with case, a caseless script written without spaces between words, or a right-to-left script), on a store an earlier release gave as the board language the tag of the user's language or `en`
- **THEN** the write is accepted and its answer names no language

#### Scenario: A store an earlier release seeded
- **WHEN** the store holds a `pulse.language` record, set by hand or seeded
- **THEN** the board, its answers and the session block are those of a store without it, and `o2b brain settings get pulse.language` answers that it is no setting

### Requirement: owner_language tags the write and sets nothing

`owner_language` on a write SHALL be optional and never refused. When it is a language tag, the agent's records of the write SHALL carry it; it SHALL seed and set nothing.

#### Scenario: A value that is no tag
- **WHEN** an agent writes with `owner_language` "English", a language's name in place of a tag
- **THEN** the write is accepted and its changes carry `language` `null`
