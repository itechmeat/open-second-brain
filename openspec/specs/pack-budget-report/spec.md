# pack-budget-report Specification

## Purpose

What a context pack says about the candidates its budget left out.

## Requirements

### Requirement: A pack says what the budget left out

A context pack with a budget above zero SHALL give each skipped entry the path of its page, and SHALL set `truncated` to true exactly when the token budget skipped a candidate. Every candidate SHALL be delivered or skipped, never both and never neither. A pack with a budget of zero reads no candidate and SHALL give neither `truncated` nor `minimum_budget`.

#### Scenario: Two of five fit

- **WHEN** five candidates of 100 tokens each are packed into 250
- **THEN** two are delivered, three are skipped with their paths, `truncated` is true and `minimum_budget` is 500

#### Scenario: A guard left an entry out

- **WHEN** an entry is skipped by a filter or a guard and all others fit
- **THEN** `truncated` is false and no `minimum_budget` is given

### Requirement: A truncated pack names the budget that holds all

A pack that is `truncated` SHALL give `minimum_budget`, the sum of every candidate the query and the guards let through, which is the smallest budget that holds them all unless the tail trim makes room.

#### Scenario: The named budget is used

- **WHEN** the same pack runs with 500
- **THEN** five are delivered, none is skipped, and `truncated` is false

#### Scenario: A packing policy

- **WHEN** a pack with a packing policy reports a `minimum_budget` and runs again with it
- **THEN** no entry is skipped for the budget
