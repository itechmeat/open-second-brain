# settlement-report Specification Delta

## Purpose

How an agent learns what became of the writes it staged for the owner's judgment, once per settlement and only with consent.

## ADDED Requirements

### Requirement: An agent is told what became of its staged write

With `write_approval.report_settled` on, an agent whose note or source page was staged for review on this device SHALL be told at its next session start on this device after the write settles whether it was applied or rejected, with the reason of a rejection, and SHALL be told nothing before. A start SHALL report at most three settlements and the count of the rest, which later starts report.

#### Scenario: Applied
- **WHEN** a note staged by an agent is applied by the operator and the agent starts a session
- **THEN** the start says that the note was applied

#### Scenario: Still pending
- **WHEN** the same note is not settled yet
- **THEN** the start says nothing about it

#### Scenario: Staged again after a rejection
- **WHEN** a note is staged, rejected, staged again under the same id and applied
- **THEN** the first staging is reported as rejected and the second as applied

#### Scenario: Another agent
- **WHEN** an agent of another name starts a session on the device
- **THEN** the start says nothing about it

#### Scenario: A host whose tool servers are installed under a name of its own
- **WHEN** a host whose installer names its tool servers stages a note through them, the note is applied, and that host and another one start a session
- **THEN** the start of that host says that the note was applied, and the start of the other one says nothing about it

#### Scenario: A start whose host cannot be told
- **WHEN** a start gives its transcript as null, as Codex does for a session it does not keep
- **THEN** it reports nothing, and a later start of the agent does

#### Scenario: The decision ledger cannot be read
- **WHEN** a start finds an open interest and the ledger of the verdicts cannot be read
- **THEN** the project block is delivered as without the report, and the interest stays

### Requirement: One settlement is reported once

Two sessions of the agent that start at the same moment SHALL report a settlement once between them. A start that is stopped before it wrote the report SHALL NOT lose it: a later start reports it. A start stopped after it wrote the report and before it recorded that, or one that is still at work a minute after it took the settlement, MAY lead to a second report. A settling whose verdict could not be written to the decision ledger is not reported.

#### Scenario: Two starts at once
- **WHEN** two sessions start together after one settlement
- **THEN** exactly one of them reports it

#### Scenario: A start killed before its output
- **WHEN** a start is killed after it took the report and before it wrote it
- **THEN** the first start more than a minute after it was taken reports it

#### Scenario: A staging whose verdict was never recorded
- **WHEN** the same agent stages an entry of the same id again later with the reports on, and that one is settled and reported
- **THEN** no start gives that verdict to the earlier staging

### Requirement: Without consent nothing is recorded or reported

With `write_approval.report_settled` off, which is the default, staging SHALL write no interest and a start SHALL report nothing. Sources staged in bulk by extraction SHALL register no interest. An interest without a verdict SHALL be deleted by the first start of its agent, with the reports on, more than 90 days after the staging. A failure to record an interest SHALL NOT fail the staging.

#### Scenario: Off
- **WHEN** a note is staged and applied with the setting off
- **THEN** no interest file is written and the next start says nothing

### Requirement: A report tells nothing private

A private note SHALL be reported without its path and its reason, one that became private after it was staged too. A note whose page is no longer in its place, and one whose rejection names a private page, SHALL be reported as a private one. A reason SHALL be told without the sign-in codes, login links and the passwords, keys and tokens it names as such.

#### Scenario: A private note
- **WHEN** a staged note that is stored privately is rejected with a reason
- **THEN** the start says that a private note was rejected, without path and reason

#### Scenario: Marked private after the staging
- **WHEN** a note is staged open and applied, and the owner marks the page private before the agent starts a session
- **THEN** the start says that a private note was applied, without its path
