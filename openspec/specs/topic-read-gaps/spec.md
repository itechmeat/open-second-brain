# topic-read-gaps Specification

## Purpose

State how an answer built from the topics of a store says that a part of the topics could not be read.

## Requirements

### Requirement: An unreadable topics record is reported

Every answer built from the topics of a store SHALL say when a topics shard could not be read in full, and SHALL NOT present the topics it did read as all there are. The list and the show of a topic SHALL carry `incomplete: true`, and the command SHALL end with the exit code an incomplete review has. A topic that was not found in such a read SHALL be refused as unreadable, not as absent. Below local reach no shard SHALL be named.

#### Scenario: The list of an unreadable store

- **WHEN** a topics shard cannot be read and `o2b topic list` runs
- **THEN** the answer says that the topics could not be read in full and the exit code is the one of an incomplete review

#### Scenario: A topic that may be in the unread shard

- **WHEN** a topics shard cannot be read and a topic that is not in the readable ones is shown
- **THEN** the refusal says that the topics could not be read, and does not say that the topic does not exist

### Requirement: A wording over an unreadable state is unavailable

The current input of a `topic-wording` item SHALL be marked unavailable while the state it is built from cannot be read in full. A take SHALL leave the item as it is, and an answer SHALL be accepted only after a recheck over a whole read.

#### Scenario: The state cannot be read at the answer

- **WHEN** a wording is out on a lease, its input changes, and the state cannot be read when the answer arrives
- **THEN** the answer is not accepted, and once the state can be read the item is replaced
