# Spec Delta: memory-query-selectors

## Purpose

How `brain_query` reads several memories by id in one call, and which selector answers when a caller sends more than one.

## ADDED Requirements

### Requirement: Memories by id in one call

`brain_query` SHALL take `ids`, one to twenty ids of preferences, retired rules and signals, and SHALL answer one row for each in the asked order. A row SHALL hold what the read of that id alone holds, under the same rules of owner and reach. The read of one signal id SHALL be the row the answer for its topic holds for it, expired or not. A signal that answer leaves out for another reason than its age, because it was corrected away or still waits to be accepted, is not found.

#### Scenario: A preference and a signal

- **WHEN** a client asks for the ids of a preference and of a signal
- **THEN** the answer holds two rows in that order, the first equal to the answer for that preference alone

#### Scenario: An id asked twice

- **WHEN** the same id stands twice in the list
- **THEN** the answer holds it twice

#### Scenario: Too many

- **WHEN** a client asks for 21 ids
- **THEN** the call is refused and the limit of twenty is named

### Requirement: A missing id does not spoil the others

An id that is unknown, malformed or not readable by the caller SHALL give the row `{id, found: false}` in its place, and the three cases SHALL not be distinguishable. A record the caller may read whose page is damaged SHALL give that row with `reason: "unparseable"`, except under an owner scope, where its owner is unknown and the row is the plain one.

#### Scenario: One of three is hidden

- **WHEN** the second of three ids belongs to another owner
- **THEN** rows one and three are answered, and row two is the row of an id that never existed

### Requirement: The narrowest selector that finds something

When a call of `brain_query` holds more than one of `preference`, `ids`, `topic` and `since`, exactly one SHALL be applied: the first in this order that finds something. Apart from `selector` the answer SHALL be that of the applied one sent alone. The answer SHALL name it and every ignored one with the reason `lower_precedence` or `not_found`.

#### Scenario: Three at once

- **WHEN** a call holds a known preference, a topic and a date
- **THEN** the preference is answered and `selector` names `topic` and `since` as `lower_precedence`

#### Scenario: The first finds nothing

- **WHEN** a call holds an unknown preference and a known topic
- **THEN** the topic is answered and `preference` is named as `not_found`

#### Scenario: A hidden first one

- **WHEN** the preference exists and the caller may not read it
- **THEN** the answer is the same as for an unknown one

#### Scenario: The page of the preference is damaged

- **WHEN** a call holds a preference whose page does not parse and a known topic
- **THEN** it fails with the error of the read of that preference alone, because the record is there
- **AND** under an owner scope, where the owner of that page is unknown, the answer is the same as for an unknown preference

#### Scenario: One selector

- **WHEN** a call holds one selector, the others absent or empty
- **THEN** the answer is what it was before, without `selector`, but for a topic under an owner scope

#### Scenario: A topic whose rule belongs to another owner

- **WHEN** a call under an owner scope holds a topic whose first rule belongs to another owner
- **THEN** that rule and its log rows are absent as for an unknown topic, and a readable rule of the topic is answered in its place

#### Scenario: Nothing finds anything

- **WHEN** none of the selectors finds something
- **THEN** the answer is that of the first one sent alone: its refusal when it is a preference, otherwise its empty answer with `selector` beside it

#### Scenario: A date that is no date

- **WHEN** a call holds a known preference and a `since` that is no instant
- **THEN** it is refused as before, because a value of the wrong form is a fault of the call and not a selector to pass over

### Requirement: The arguments of a topic go with it

The arguments `at` and `show_expired` belong to `topic`. When `topic` was sent and another selector is applied, the entry of `topic` SHALL name them under `arguments`. When `topic` was not sent, they SHALL be refused as before.

#### Scenario: Every argument filled

- **WHEN** a call holds a known preference, a topic, a date, `at` and `show_expired`
- **THEN** the preference is answered, and `selector` names `topic`, with `at` and `show_expired`, and `since` as `lower_precedence`

#### Scenario: No topic to belong to

- **WHEN** a call holds a known preference and `show_expired`, and no `topic`
- **THEN** it is refused as before
