# content-stop Specification

## Purpose

State what a stopped brain does with content writes: which writes it refuses, how a stop reaches a running pass, and what stays readable while it holds.

## Requirements

### Requirement: A stopped brain takes no content write

While the vault is frozen, or a store migration, its rollback or the removal of the legacy tree holds it, a brain that keeps its pages SHALL refuse every content write whose records live in the store: topics, cards, placements, milestones, the pulse board, the subjects of rules, content repairs and their undo. The refusal SHALL carry the message a page write gets, SHALL come before the first record, and SHALL end a command with the exit code of `o2b brain feedback`.

#### Scenario: A topic on a frozen brain

- **WHEN** the vault is frozen and `o2b topic create` runs on a brain that keeps its pages
- **THEN** it ends with exit code 1 and one line that names the freeze and `o2b brain unfreeze`, and nothing is written

#### Scenario: A card during a migration

- **WHEN** a store migration of the vault holds this machine and a card is noted, closed or placed
- **THEN** the write is refused with the message of the migration, and nothing is written

#### Scenario: A server started for another vault than its configuration names

- **WHEN** the vault an MCP server was started for is frozen, and its configuration names another vault
- **THEN** a write of `brain_topic` and the attachment of a note to a topic are refused with the freeze, and nothing is written

#### Scenario: A repair on a frozen brain

- **WHEN** a content repair that owes records runs on a frozen brain
- **THEN** the rule is reported as failed with the refusal, and none of its records is written

#### Scenario: A gate left behind by a finished migration

- **WHEN** a brain is served from the store and a migration gate still names its vault
- **THEN** its writes go on, since the gate is a leftover there

### Requirement: A freeze marker that cannot be looked at stops writes and names the way out

Only a look that proves nothing is at the place of the freeze marker SHALL count as no freeze. When the look fails for another reason, every content write SHALL be refused, and the refusal and the doctor SHALL say that the place cannot be examined and what to make readable. `o2b brain freeze` and `o2b brain unfreeze` SHALL NOT report a result then. For such a place the doctor SHALL name no command as its next step. Once the place can be read, a brain that was never frozen SHALL write again.

#### Scenario: The state folder cannot be entered

- **WHEN** this account may not enter the folder of the marker of a brain nobody froze
- **THEN** a write is refused with the errno and the way out, and the first write after the folder is readable goes through

### Requirement: A link at the place of the freeze marker is judged by where it leads

A link at the place of the freeze marker that leads nowhere, because it loops or its target is gone, SHALL stop writes, and the refusal and the doctor SHALL name `o2b brain unfreeze` as the way out. A link whose target cannot be examined for another reason SHALL count as a place that cannot be examined, since a freeze may stand there.

#### Scenario: The marker is a link into a folder that cannot be entered

- **WHEN** a link to a freeze marker stands at the marker's place, and this account may not enter the folder of its target
- **THEN** a write is refused with what to make readable, and neither the refusal nor the doctor says that the link leads nowhere

#### Scenario: The marker is a link that leads nowhere

- **WHEN** a link loop, or a link whose target is gone, stands at the marker's place and `o2b brain unfreeze` runs
- **THEN** the link is removed, nothing it names is touched, and writes go on

### Requirement: A stop reaches a running pass

On a brain that keeps its pages, the topics' part and the board's part of a dream pass SHALL refuse by name when a freeze or a migration began after the pass did, before they write anything, and SHALL NOT answer as if they had nothing to do.

#### Scenario: A freeze between two parts of a pass

- **WHEN** the vault is frozen after a pass passed its first check and before the board's part starts
- **THEN** the board's part refuses with the freeze and writes no record

### Requirement: The pulse page outlives a stop

A check of the pulse board SHALL keep the page current while the brain is stopped, and SHALL leave a displaced item its number until the stop is lifted.

#### Scenario: A displaced item on a frozen brain

- **WHEN** two devices gave one number to two items and the vault is frozen
- **THEN** the check writes no record and does not fail, and the first check after the freeze gives the item its new number

### Requirement: A request stays with the brain it was made for

A server started for one configuration SHALL read and write the board of that configuration, whatever configuration the environment names.

#### Scenario: Two brains on one machine

- **WHEN** a server of one brain answers a board request while the environment names another
- **THEN** nothing of the other brain is shown, and nothing is written to it
