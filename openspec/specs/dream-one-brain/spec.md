# dream-one-brain Specification

## Purpose

State that a dream entry given a configuration reads and writes the brain that configuration names and no other, and that it reports each outcome as it ended.

## Requirements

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
- **AND** a resource the server reads and a large result it parks are of that config's brain

#### Scenario: The environment names a place directly

- **WHEN** `VAULT_DIR`, a linked project folder or `OPEN_SECOND_BRAIN_STORE_ROOT` names a vault or a store
- **THEN** that place outranks the vault or store of every config, a given one too, as before
- **AND** `--vault` names the vault of the pass alone, not the store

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
- **AND** no other text of the second changes

#### Scenario: The signal cannot be renamed

- **WHEN** the free name cannot be written into a consumed signal or given to its file
- **THEN** the pass stops with an error that names the signal, before it writes a rule
- **AND** a signal that is only archived is reported instead and stays in the inbox

#### Scenario: The page that holds the name cannot be read

- **WHEN** the entry of that name in `processed/` cannot be read
- **THEN** it stays, the signal takes a free name and the pass goes on

### Requirement: Unknown state is reported as unknown

`o2b dream status` and the doctor SHALL report the replay state, or whether dream waits for sync, as unknown when a record of the `settings` stream they are read from cannot be read.

#### Scenario: A settings shard is damaged

- **WHEN** a `settings` shard has a line that cannot be read, or the body of an owner record has not arrived
- **THEN** the status and the doctor name what is missing and do not say that nothing waits

### Requirement: The files of an agent run stay with their owner

The folder of the run files SHALL be restricted to its owner before the first file is written, and a rollup target SHALL be refused when it leaves `Brain/rollups/` in either separator form.

#### Scenario: The first run

- **WHEN** a pass or the agent check starts an agent
- **THEN** the runs folder is restricted while it is still empty
