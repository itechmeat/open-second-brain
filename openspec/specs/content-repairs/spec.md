# content-repairs Specification

## Purpose

State how stored content is repaired by declared, reversible rules: what a repair may write, how it is stopped, previewed and undone, and which release may write a kind of record.

## Requirements

### Requirement: Repairs are declared rules, and done is derived

Every content repair SHALL be a registered rule that declares an immutable id, the version that introduced it, its scope, kind and cost, the record kinds or device-local paths it may write, the rules that must converge first, the streams it reads, why what it emits is safe for an older reader, a pure and bounded detection and a deterministic plan. No record SHALL mark a rule done: a rule SHALL count as converged where its detection finds nothing.

#### Scenario: A second run appends nothing
- **WHEN** every rule ran on a store and runs again with no new record
- **THEN** no record is appended and no file is moved

#### Scenario: An older machine syncs in old-shape records
- **WHEN** a rule ran, and a machine on an older release then appends records with the defect
- **THEN** the next pass repairs exactly the new records and appends nothing for those repaired before

### Requirement: A repair never deletes and never overrides the owner

A repair SHALL NOT write a tombstone kind and SHALL NOT write a record of the owner's authority. A target whose current record carries the owner's authority SHALL be left as it is and named as a proposal. Every record a repair writes SHALL carry the authority `product` (an agent's when an agent did the work) and provenance naming the rule, its version, the run, a key derived from the rule and the target, and the target.

#### Scenario: A sample the owner kept
- **WHEN** a lane entry carries a test sample's signature and its current record has the owner's authority
- **THEN** no quarantine is written for it

#### Scenario: Two machines repair one target
- **WHEN** two clones of a store run the same rule before they sync, and are then synced in either direction
- **THEN** both fold to the same state, the records of one target share one key, and a run after the sync appends nothing

### Requirement: Repairs run without loading the machine

Nothing SHALL run at install time. A session start and a server start SHALL only compare a device-local fingerprint; when it is unchanged nothing SHALL run, and changed shards alone SHALL start a pass at most once an hour. Device-local rules SHALL run in place; store rules SHALL run in a detached worker, one per store per machine, under a pass budget, with a back-off per failing rule of one hour doubling to twenty-four, and a failing rule SHALL NOT stall the others.

#### Scenario: An idle start
- **WHEN** a session starts on a store of ten thousand records whose fingerprint has not changed since the last pass
- **THEN** nothing is read beyond the shard listing, and the check takes a few milliseconds

#### Scenario: A rule fails
- **WHEN** a rule's plan breaks its contract
- **THEN** that rule fails with a back-off, a rule that names it in `after` waits, and the other rules repair

### Requirement: The owner can stop, preview and undo every repair

The setting `repairs.off` and the environment variable `O2B_REPAIRS_OFF` SHALL turn off one rule, several or all. `o2b brain repair run --dry-run` SHALL write no byte and name every target a run would change. `o2b brain repair undo` SHALL write the owner's records that void what the named repairs wrote and exempt their targets from the rule; the owner's own later change SHALL stand. The pulse gate SHALL deny the undo to an agent's shell.

#### Scenario: Undo
- **WHEN** the owner undoes a run
- **THEN** every fold returns to what it held before the run, and a later run does not repair those targets again

### Requirement: The quarantine is a general, reversible state

A `content-quarantine` record SHALL hide one record or one lane entry from the human view and the task board's projection without deleting it, and SHALL be released by the owner's record or undo.

#### Scenario: Leaked samples
- **WHEN** the rule `leaked-test-samples` quarantines the samples a test run wrote into a real store
- **THEN** they leave `decisions.md`, its year pages and the history week, their review obligation leaves the task board's projection, and the undo brings them back

### Requirement: Semantic repairs go to agents in checked batches

A semantic rule SHALL pre-filter deterministically first and offer the rest to agents through `brain_rules` in batches of at most twenty with a closed answer set that includes `uncertain`. A batch whose ids do not match, whose decided answers collapse to one label, or that contradicts the pre-filter SHALL be rejected whole with nothing written, and two rejected batches SHALL hold the breaker for a day. The pre-filter SHALL never classify a rule as about the person.

#### Scenario: A collapsed batch
- **WHEN** an agent answers a batch of seven rules all with the same subject
- **THEN** the batch is rejected and nothing is written

### Requirement: Store requirements name the version that may write a kind

A `store-requirement` record SHALL name a rule, record kinds, the minimum product version that may write them and the release that wrote it. Only a release's repair worker SHALL write one, and only the owner SHALL withdraw one, with one command. Of two records for one rule, the last in record order SHALL hold on every machine.

#### Scenario: The owner withdraws a requirement
- **WHEN** the owner runs `o2b brain repair withdraw <rule>`
- **THEN** the rule's requirement gates nothing on any machine that synced the withdrawal, and no release publishes it again

### Requirement: A store requirement no release wrote gates nothing

A `store-requirement` record of another authority or writer, with a version that does not parse, with a minimum version above the release that wrote it, or with names that are not record kinds SHALL be ignored and reported, and SHALL gate nothing. The records a machine needs to stay coherent (the `settings` stream, the undo records, compaction) SHALL never be gated.

#### Scenario: A requirement no release wrote
- **WHEN** the store holds a requirement of agent authority, or one whose minimum version does not parse
- **THEN** no kind is gated by it, and `o2b brain doctor` reports it as ignored

#### Scenario: A requirement naming a coherence record
- **WHEN** a requirement names `repair-undo` and a view writer's release
- **THEN** both are written by every release as before

### Requirement: An older release keeps reading and stops writing the named kinds

A release from this one on that is older than a requirement SHALL keep reading, SHALL NOT append the named kinds, and SHALL tell its user to update; a downgrade SHALL keep the gate. Each device's release SHALL be recorded, and the owner SHALL be told once which device runs an older release.

#### Scenario: A reserved kind
- **WHEN** the store holds a requirement for a kind with a minimum version above this release
- **THEN** an append of that kind is refused with the requirement's line, and other kinds are written
