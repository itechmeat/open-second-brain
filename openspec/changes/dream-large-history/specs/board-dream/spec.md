# Spec Delta: board-dream

## ADDED Requirements

### Requirement: Accepted answers are read first and every pass gets on

Before a live pass the logs its accepted board answers point to SHALL be read first, apart from the search for new logs and without a limit on their number, the smallest first, and each only up to the last turn of its offer. When a part of the reads fails, what was read before SHALL be used.

#### Scenario: The search for new logs does not end

- **GIVEN** three accepted answers whose logs can be read
- **WHEN** the search of this machine's logs outlasts the time of the reads or fails
- **THEN** the pass applies the three answers and says that the session logs were not read

#### Scenario: A log that has grown

- **WHEN** a log holds many turns after the last turn of its offer
- **THEN** the read for the answer ends at the offer's last turn

### Requirement: The time of the reads follows from the pass

The time of the reads before a pass SHALL be derived from what the pass has left, and never be a fixed figure where the pass has a limit. When it ends, what was read before SHALL be used. An answer whose log was not read for lack of time SHALL stay accepted, and SHALL NOT count as one whose log cannot be read.

#### Scenario: More answers than the time allows

- **WHEN** the time of the reads ends before the logs of all accepted answers were read
- **THEN** the pass applies those that were read, the others stay accepted, and following passes apply them until none is left

#### Scenario: One log hangs

- **WHEN** the log of the first accepted answer does not answer a read
- **THEN** the logs of the other answers are read and applied in the same pass

### Requirement: A search of the logs that ends early goes on in the next pass

When the time of the reads ends during the search of this machine's logs, the pass SHALL use the logs found so far, SHALL say that a part of the logs was read, and SHALL keep the place it reached in the device's scan ledger. The next search SHALL begin after that place and wrap around, and SHALL look at one log at least. A search that ends whole SHALL drop the place. A search that ended early SHALL NOT mark a relayed quote as missing.

#### Scenario: Many logs of other folders come first

- **GIVEN** more logs of other folders than one pass has time to look at, before the logs of this store
- **WHEN** several passes run
- **THEN** each looks further than the one before, and the logs of this store are offered

#### Scenario: A quote whose log was not looked at

- **WHEN** the search ended before the log of a relayed quote's session was found
- **THEN** the card gets no `quote-missing` mark in that pass
