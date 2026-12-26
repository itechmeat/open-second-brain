# Spec Delta: dream-model-work

## ADDED Requirements

### Requirement: A take fits what a host leaves in the conversation

The answer of a take SHALL be at most 38,000 bytes, measured on the whole answer as the host receives it, with the escaping of JSON counted. The batch size SHALL remain the highest number of items of a take. An item that no longer fits SHALL NOT be leased by that take. The tools of the session SHALL declare the size a text answer may have as `anthropic/maxResultSizeChars`, and no behaviour SHALL depend on a host that reads it.

#### Scenario: Ten large items

- **WHEN** ten items whose texts together exceed the limit are ready and the batch size is ten
- **THEN** each take answers within the limit, only the items it holds are leased, and all ten are answered in one session

#### Scenario: Text that grows when it is escaped

- **WHEN** the texts of the items consist of quotation marks and line breaks, or of characters of several bytes
- **THEN** each take still answers within the limit

### Requirement: An item larger than one answer is handed out in parts

An item that does not fit one answer SHALL be handed out in numbered parts, one per take, each within the limit. Every part but the last SHALL say that a text that is cut goes on in the next one, and the pieces of a text in sequence SHALL be the whole text. The item SHALL be answered once, and an answer before its last part was handed out SHALL be refused and recorded nowhere, also after the session's server was started again.

#### Scenario: An item of several parts

- **WHEN** a session takes an item of four parts, answers after the first, takes the other three and answers again
- **THEN** the first answer is refused, the second is accepted, and the parts held the whole text of the item

#### Scenario: A queue from an earlier release

- **GIVEN** a queue whose large items were leased many times and never answered
- **WHEN** passes run after the update
- **THEN** the items are handed out in parts and answered, without a command

### Requirement: A lease that ends between two parts ends no session

When the lease of an item ends between two of its parts, the next take SHALL hand out other ready work, and the item SHALL be handed out again from its first part. The same SHALL hold when the session's server is started again between two parts.

#### Scenario: The lease ends between two parts

- **WHEN** a session took the first part of an item and its lease ends before the next take
- **THEN** that take hands out another ready item, and the first one comes again in the same session

#### Scenario: The server is started again between two parts

- **WHEN** a session took the first part of an item and its server is started again
- **THEN** an answer to the item is refused, and the item is handed out again from its first part

### Requirement: Work that cannot be handed out hides no other

When everything a take chose turns out closed, or not readable now, the take SHALL look for other ready work, a large item that came back included, before it answers that nothing is left.

#### Scenario: The last small question is gone

- **GIVEN** a large item that came back, and a small question whose subject is gone
- **WHEN** a session takes work
- **THEN** it gets the large item

### Requirement: A large item holds up nothing

A large item that was handed out before without an answer SHALL give way to everything else that is ready until half of the session's time or items is used, and the first take of a session SHALL hand out other work where there is any. The parts of an item SHALL count as one item of the item budget.

#### Scenario: A large item that was never answered

- **GIVEN** a large item an earlier session gave back, and small items that are ready
- **WHEN** a session takes work
- **THEN** it gets the small items first and the large one after them

### Requirement: An item has at most eight parts

An item that would need more than eight parts SHALL have its longest texts shortened at a marked place that says how much is left out. An item that still needs more than eight parts SHALL fail with that reason as a failed attempt, and the take SHALL go on with other ready work.

#### Scenario: An item of several million characters

- **WHEN** an item holds a text far above what eight parts carry
- **THEN** it is handed out in the parts allowed, with the beginning and the end of the text and a mark with the number of characters left out between them

### Requirement: Large items that came back take turns

Once half of the time or of the items of a session is used, a session of two items or more SHALL hand out one large item that came back, also while other work is ready. Among such items the one leased longest ago SHALL come first.

#### Scenario: Small work fills every session

- **GIVEN** two large items that came back, and more small items than a session holds
- **WHEN** several sessions run
- **THEN** each hands out one of the large items, and the two take turns

### Requirement: Work that was not reached names its cause

Where the dream agent answers an operation, the reason `not-reached` SHALL name what the agent's last run on this machine met: no time left in the pass, a session that used all its time, a session that ended early for another reason, a session that ended before the item, or no run yet. It SHALL name `dream.model_budget_ms` only for work the decision model answers.

#### Scenario: The session used its time

- **WHEN** items of the dream agent wait after a session that ended at its time limit
- **THEN** the hint names `dream_agent_budget_ms` and not `dream.model_budget_ms`

#### Scenario: The decision model did not reach a question

- **WHEN** a question waits whose use the decision model enforces
- **THEN** the hint names `dream.model_budget_ms`
