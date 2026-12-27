# dream-late-answers Specification

## Purpose

How the nightly pass treats an answer of a model that arrives after its input has changed.

## Requirements

### Requirement: An accepted answer is applied only to its own input

Right before an accepted answer is written, its input SHALL be read again. When a source is gone from it, the item SHALL be closed and a waiting one over the present input left. An input of which nothing is left SHALL cancel the item. An input that cannot be read in full SHALL leave the item for the next pass. None of the three SHALL write a note.

#### Scenario: One of two sources is removed

- **WHEN** a summary over the rules A and B was accepted and A is removed before the pass
- **THEN** no note holds a word of A, and an item over B alone waits

#### Scenario: Every source is removed

- **WHEN** both rules are removed
- **THEN** no note is written and the item is cancelled

#### Scenario: A source became private

- **WHEN** a source becomes private after the answer was accepted
- **THEN** the note is written as private, also when an earlier pass had written it as shared and stopped before its record

#### Scenario: A part of the store cannot be read

- **WHEN** a part of the store that holds the sources cannot be read during the pass
- **THEN** no note is written, the item stays accepted, and a later pass that can read it applies it

#### Scenario: A crash after the note

- **WHEN** the pass dies after the note and before its record, and the source is unchanged
- **THEN** the next pass leaves one note and one record

### Requirement: Operations are checked unless they check themselves

An operation SHALL be checked before its apply unless it declares that it checks its input itself. The board operations SHALL keep their recorded refusal of a stale input.

#### Scenario: A stale board question

- **WHEN** the card of an accepted board answer has moved on
- **THEN** the item ends with the recorded refusal, as before

### Requirement: An upper summary ignores a cancelled lower one

A summary over summaries SHALL count no lower item that was closed without a result. With none left it SHALL be cancelled.

#### Scenario: The only day was cancelled

- **WHEN** the only day of a week was cancelled because its sources are gone
- **THEN** the week is not offered and not written

### Requirement: The pass says what it left out

The report of the pass SHALL count the answers it left out right before their write because their input changed or is gone. An operation that checks its input itself, and one that topic planning applies, SHALL not be part of the count.

#### Scenario: One skipped answer

- **WHEN** one accepted answer meets a changed input
- **THEN** the report names one answer left out and no failure
