# Spec Delta

## ADDED Requirements

### Requirement: The given config decides every read and write

A dream entry that is given a config SHALL read and write only the brain that config names: its signals, rules, coverage, leases, ledgers, log, snapshots, trigger records and staged bundles. The brain the process environment names SHALL keep every byte, and none of its records SHALL reach the given brain.

#### Scenario: A pass on one of two brains

- **WHEN** `o2b dream run --config <A>` runs while the environment names brain B
- **THEN** the rules, consumed signals and coverage of A come from the signals of A
- **AND** B is byte-identical and no text of B is in A

#### Scenario: The other brain is private

- **WHEN** the signals of B are private and a pass is given A
- **THEN** no partition of A holds any of them

#### Scenario: A server, a staged bundle and a launched agent

- **WHEN** an MCP server started with a config runs or stages a pass, or a pass starts an agent
- **THEN** the tool, the bundle and the agent use that config

### Requirement: A retirement is reported as it ended

A dream pass SHALL name a retirement in its summary and log only when the rule left the active rules, under the name of the page that was written, and SHALL report one that failed as a warning with its reason. It SHALL replace no page in `Brain/retired/`.

#### Scenario: Another text holds the name

- **WHEN** a rule is due to retire and `ret-<slug>.md` holds another text
- **THEN** that text stays and the rule retires as `ret-<slug>-2`
- **AND** the next pass has nothing left to do

#### Scenario: A stopped pass wrote the page

- **WHEN** a pass stopped after it wrote the retired page and before it removed the active one
- **THEN** the next pass removes the active page and writes no second one

#### Scenario: The page cannot be written

- **WHEN** the retired page cannot be written
- **THEN** the rule stays active, the summary carries `retire-failed` with the reason, and neither summary nor log names the rule as retired

### Requirement: A consumed signal replaces no other

A dream pass SHALL give an inbox signal whose name in `processed/` a different signal holds a free name, the same in its id, its file and every reference the pass writes. A byte-identical page SHALL count as the same signal.

#### Scenario: A topic is written twice on one day

- **WHEN** a signal is written under the name of one a pass already consumed, and a pass consumes it
- **THEN** `processed/` holds both, the second under an id ending in `-2`
- **AND** a rule drafted from the second cites that id
