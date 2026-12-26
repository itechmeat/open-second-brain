# pulse-session Specification Delta

## ADDED Requirements

### Requirement: A cut summary ends at a word

Where a line for an agent (the session block, a reply line, a compact listing) has no room for a whole summary, the summary SHALL end at the end of a word with an ellipsis, and SHALL be cut inside a word only when the words before it fill less than half of the room.

#### Scenario: A long summary an earlier release stored
- **WHEN** the board holds an item whose summary has 400 characters in words, and the session block and the compact listing are built
- **THEN** each holds the beginning of the summary up to the end of a word, and an ellipsis

#### Scenario: A summary without spaces
- **WHEN** the summary has 400 characters and no white space
- **THEN** it is cut where the room ends, with an ellipsis
