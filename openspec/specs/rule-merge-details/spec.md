# rule-merge-details Specification

## Purpose

What a merge of two rules must name before it drops a detail that only one of them holds.

## Requirements

### Requirement: A merge names every detail it would lose

A merge of two rules SHALL be refused before any write when the dropped rule holds a number, a date written in digits or a name of two or more capitalised words that the kept rule does not hold. The refusal SHALL name every such detail, except for the first word of a sentence and for what the caller or the log may not read, both described below. The dry run SHALL give the same answer.

#### Scenario: A limit and a name

- **WHEN** the kept rule says "Keep one import batch at 5,000 rows" and the dropped one adds "from 2027-01-15 ask Ada Lovelace above 7500"
- **THEN** the merge is refused, names `2027-01-15`, `7500` and `Ada Lovelace`, and both rules stay as they were

#### Scenario: Nothing is missing

- **WHEN** every number, date and name of the dropped rule stands in the kept one
- **THEN** the merge does what it did before

#### Scenario: The hygiene

- **WHEN** the hygiene applies a merge that would lose a detail
- **THEN** it does not merge, reports the reason and keeps the finding

### Requirement: Spelling is no loss

A comma, a space, an apostrophe or an underscore between thousands, upper and lower case, white space and the order of the details SHALL make no difference. When a name starts a sentence its first word SHALL not be compared, because it may be an ordinary word. A word behind a colon starts no sentence.

#### Scenario: Another spelling of a number

- **WHEN** one rule writes `10,000` and the other `10 000`
- **THEN** no detail is missing

#### Scenario: A verb before a name

- **WHEN** the dropped rule begins "Ask Ada Lovelace" and the kept one ends "approved by Ada Lovelace"
- **THEN** no detail is missing

### Requirement: Dropping a detail is said

With `--drop-details` the merge SHALL go through, and its output and its log event SHALL name the details that were dropped. The bypass of the entity guard SHALL not imply it.

#### Scenario: The old bypass alone

- **WHEN** a merge that would lose a detail is called with `--force` only
- **THEN** it is refused

### Requirement: The refusal tells only what the caller may read

A caller that may not read the dropped rule SHALL get the fixed answer for a withheld entry and no word of the missing details, and SHALL NOT be able to accept the loss. A detail missing from a private region of the text, or a part of a secret, SHALL be said without its words, in the refusal, the plan and the log event alike, and a detail everyone could read SHALL NOT count as held by a private region of the kept rule.

#### Scenario: A private rule from below local reach

- **WHEN** a caller below local reach merges a rule it may not read
- **THEN** no word of that rule is in the answer

#### Scenario: A private region

- **WHEN** the only detail the kept rule lacks stands in a private region of the dropped one
- **THEN** the merge is refused over a private detail, and with `--drop-details` the log event holds no word of the region
