# git-history-ingest Specification

## Purpose

State how an incremental ingest of a git history accounts for every commit: when its watermark moves, what a run reports as left, and how gaps are found again.

## Requirements

### Requirement: The watermark never passes an unread commit

An incremental git ingest SHALL move its watermark only when every commit between the watermark and the head was read or named as unparseable. Until then a later run SHALL read the commits of that range the store does not hold. A run in which git fails SHALL leave the watermark as it was and report the failure.

#### Scenario: More new commits than the bound
- **WHEN** a run with bound 3 meets 8 new commits and is repeated
- **THEN** the third run ends with all 8 stored, each once, and the watermark at the head

#### Scenario: Branches and merges
- **WHEN** the range holds merged branches longer than the bound
- **THEN** repeated runs end with every commit reachable from the head stored

### Requirement: A run says what it left

An incremental git ingest that leaves commits unread SHALL report their number in its warning and in the field `remaining_commits`. A bounded first run or full re-scan SHALL say in its warning that older history was left out. Every run SHALL name in its warning each commit it met that could not be parsed.

#### Scenario: Something is left
- **WHEN** a run with bound 3 meets 8 new commits
- **THEN** it reports 5 commits left and that running the ingest again reads them

#### Scenario: A commit that cannot be parsed
- **WHEN** git gives a commit of the range in a form that cannot be parsed
- **THEN** the run names it, stores the others and does not keep the watermark back for it

### Requirement: Commits passed over earlier are found

An incremental git ingest SHALL also read a commit reachable from the head that the store does not hold although it holds an ancestor of it. History older than a bounded first run SHALL stay out until a run names a bound that reaches it.

#### Scenario: A hole above stored commits
- **WHEN** the store holds the oldest and the newest commits, and the watermark is at the head
- **THEN** an ordinary run reads the commits between them

#### Scenario: A bounded first run
- **WHEN** a first run stored the 2 newest of 6 commits and a run without a named bound follows
- **THEN** that run stores nothing, and a run with bound 5 stores 3 more

### Requirement: A named bound brings the newest commits

After an incremental git ingest with a named bound N the store SHALL hold the newest N commits of the history that git can give. Other unread commits SHALL be left to the next run.

#### Scenario: A bound below the backlog
- **WHEN** 8 commits are new and a run names bound 3
- **THEN** the 3 newest are stored, 5 are reported as left, and the next run without a bound stores them

### Requirement: The whole history is listed only when a gap is possible

An incremental git ingest without a named bound SHALL list only the range after the watermark when an earlier run proved, for the commits the store holds now, that none is missing. In every other case it SHALL look at the whole history.

#### Scenario: Nothing changed but the head
- **WHEN** a complete run is followed by new commits and another run
- **THEN** that run lists the range after the watermark only and stores the new commits

#### Scenario: The store changed
- **WHEN** a stored commit is gone, or a sync brought others, since the last run
- **THEN** the next run looks at the whole history and reads what is missing
