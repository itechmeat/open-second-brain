# git-history-ingest

## ADDED Requirements

### Requirement: The watermark never passes an unread commit

An incremental git ingest SHALL move its watermark only when every commit between the watermark and the head was read or named as unparseable. Until then a later run SHALL read the commits of that range the store does not hold. A run in which git fails SHALL leave the watermark as it was and report the failure.

#### Scenario: More new commits than the bound
- **WHEN** a run with bound 3 meets 8 new commits and is repeated
- **THEN** the third run ends with all 8 stored, each once, and the watermark at the head

#### Scenario: Branches and merges
- **WHEN** the range holds merged branches longer than the bound
- **THEN** repeated runs end with every commit reachable from the head stored

### Requirement: A run says what it left

A git ingest that leaves commits unread SHALL report their number in its warning and in the field `remaining_commits`.

#### Scenario: Something is left
- **WHEN** a run with bound 3 meets 8 new commits
- **THEN** it reports 5 commits left and that running the ingest again reads them

### Requirement: Commits passed over earlier are found

An incremental git ingest SHALL also read a commit reachable from the head that the store does not hold although it holds an ancestor of it. History older than a bounded first run SHALL stay out until a run names a bound that reaches it.

#### Scenario: A hole above stored commits
- **WHEN** the store holds the oldest and the newest commits, and the watermark is at the head
- **THEN** an ordinary run reads the commits between them

#### Scenario: A bounded first run
- **WHEN** a first run stored the 2 newest of 6 commits and a run without a named bound follows
- **THEN** that run stores nothing, and a run with bound 5 stores 3 more
