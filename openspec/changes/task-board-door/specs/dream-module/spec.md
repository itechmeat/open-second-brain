# Spec Delta

## ADDED Requirements

### Requirement: The queue group holds the hash of an item's input

The group `queue` of the dream handle SHALL hold `dreamWorkInputHash`, the identical binding its file declares. The group SHALL load no file it did not load before.

#### Scenario: The group is loaded

- **WHEN** the group `queue` resolves in a fresh process
- **THEN** it holds `dreamWorkInputHash`, and its load set equals the set before the member was added

### Requirement: The context of a work operation carries the queue

The context the queue hands to a work operation SHALL carry the functions of the queue an operation may call and, while answers are applied, the reads its caller made for that store. An operation of another module SHALL need no value import of the queue to run. The set and the order of the registered operations SHALL not change.

#### Scenario: An operation reads the queue

- **WHEN** an operation of the task board produces or checks its items
- **THEN** it reads the queue through its context, and the items equal those of the base byte for byte

#### Scenario: The reads of another store

- **WHEN** a context holds reads made for a store other than the one the item belongs to
- **THEN** the operation does not use them

#### Scenario: Two passes in one process

- **WHEN** the answers of two brains are applied one after the other in one process
- **THEN** no read made for the first reaches an operation of the second
