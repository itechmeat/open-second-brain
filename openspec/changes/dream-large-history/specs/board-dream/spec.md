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

### Requirement: A long log keeps none of the others waiting

The turns of one new log SHALL take at most half of the time that is left when its turn comes, on the clock of the reads and not by a timer alone. The first log of a pass whose read was cut, by the clock or by a timer, SHALL be offered as far as it was read, and the following passes SHALL offer the rest. A later log whose read was cut SHALL be offered only when what was read fills an offer.

#### Scenario: The oldest new log is very long

- **GIVEN** a new log of several thousand turns, and five short ones after it
- **WHEN** a pass has time for a part of the long one only
- **THEN** the five short logs are offered in that pass, and the long one as far as it was read

#### Scenario: A short new log every day

- **GIVEN** a long log of which a part was offered, and a new log of four turns before each pass
- **WHEN** several passes run
- **THEN** the long log is offered on from pass to pass, or a pass that cannot reach its next turn says so

### Requirement: A log no pass has time for is named

A pass that reaches no new turn of the first log whose read was cut SHALL say so with the warning `board-log-not-reached`, which names the setting `safeguard_timeout_dream_seconds` and no path. The next pass SHALL read the other logs of its kind before that one.

#### Scenario: No pass reaches the next turn

- **WHEN** half of the time of the search ends before the first turn of the log that was not offered yet
- **THEN** the pass gives the warning `board-log-not-reached`

#### Scenario: An older long log beside it

- **GIVEN** a log no pass has time for, and an older one that fits in half of the time
- **WHEN** several passes run
- **THEN** the older one is offered to its last turn

### Requirement: A search of the logs that ends early goes on in the next pass

When the time of the reads ends during the search of this machine's logs, the pass SHALL use the logs found so far, SHALL say that a part of the logs was read, and SHALL keep the place it reached in the device's scan ledger. The next search SHALL begin after that place and wrap around, and SHALL look at one log at least. A search that ends whole SHALL drop the place, unless its first long log reached no new turn.

#### Scenario: Many logs of other folders come first

- **GIVEN** more logs of other folders than one pass has time to look at, before the logs of this store
- **WHEN** several passes run
- **THEN** each looks further than the one before, and the logs of this store are offered

### Requirement: Only a whole search checks a relayed quote

A search that ended early SHALL NOT mark a relayed quote as missing, and what several such searches found of a session SHALL NOT be put together: while every search ends early, relayed quotes stay unchecked.

#### Scenario: A quote whose log was not looked at

- **WHEN** the search ended before the log of a relayed quote's session was found
- **THEN** the card gets no `quote-missing` mark in that pass
