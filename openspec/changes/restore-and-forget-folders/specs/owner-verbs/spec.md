# owner-verbs

## ADDED Requirements

### Requirement: Restoring rules and forgetting a folder are the owner's

`o2b brain rules restore --apply` and `o2b brain forget-source --folder --confirm` SHALL be commands of the owner, with the check every such command has. Their previews and the forget of a single source SHALL stay open to agents. No tool SHALL offer either of the two.

#### Scenario: An agent's shell call

- **WHEN** an agent runs one of the two with its writing flag and no statement of the owner
- **THEN** it is refused as the owner's command and nothing is written

#### Scenario: The words in another order

- **WHEN** an agent puts the flags of one of the two before its other words
- **THEN** the call is refused the same way

#### Scenario: An agent's preview

- **WHEN** an agent runs one of the two without its writing flag
- **THEN** it gets the preview

#### Scenario: One source

- **WHEN** an agent forgets one source as before
- **THEN** the call works as before
