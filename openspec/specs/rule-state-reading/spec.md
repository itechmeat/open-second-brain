# rule-state-reading Specification

## Purpose

How the state of a rule is read from its records: retirement and return, the reason shown for it, the deadline of a trial, and the repair of states that disagree.

## Requirements

### Requirement: The state of a rule is read as one thing

A reader of the store SHALL take the status of a rule, the fields of its retirement and the deadline of its trial from records that belong together, in every order in which the records arrive. What is stored SHALL NOT change, and the digest two machines compare SHALL hold the fields as they are resolved one by one, so that a machine with an older release agrees on it.

#### Scenario: A rule recorded again after its retirement

- **WHEN** an earlier release retired a rule and the owner recorded it again
- **THEN** the rule can be read, with its status and its deadline, and no command is needed

#### Scenario: Two machines with different releases

- **WHEN** a machine with an earlier release and one with this release hold the same records
- **THEN** their digests of the rules are equal

### Requirement: A retirement ends with a return of its rank

A retired rule SHALL read as live again only from a later version of the rule at the authority of the retirement or above: one that clears the time of the retirement, or a whole live version created no earlier than the retirement. From then on the status SHALL be decided among the records from that version on. An edit made on a machine that had not read the retirement SHALL end nothing where its status has a lower authority.

#### Scenario: The owner returns a rejected rule

- **WHEN** the owner rejects a rule and later records it again, and the two records arrive in either order
- **THEN** the rule reads as confirmed

#### Scenario: An agent cannot undo a rejection

- **WHEN** the owner rejected a rule and an agent writes a later live version of it
- **THEN** the rule stays retired

#### Scenario: An edit that did not know of the rejection

- **WHEN** the owner edits the rule on a machine that has not received the rejection made on another one
- **THEN** the rule stays retired on every machine that holds both records

### Requirement: A retired rule reads with the reason of its own retirement

The fields of a retirement SHALL be read from the record that retired the rule where an earlier return of the rule had cleared them.

#### Scenario: A pass retires a rule the owner had brought back

- **WHEN** the owner brought a rule back after a rejection and a dream pass retires it later as an expired trial
- **THEN** the rule reads as retired with the reason `expired-unconfirmed` and the time of that pass

### Requirement: A trial has its own deadline

An unconfirmed rule SHALL have the deadline of its present trial, also where a record of a higher authority still holds the deadline of an earlier life. A deadline the owner set during the present trial SHALL stay when a machine that has not read it writes the trial again.

#### Scenario: A confirmed rule put on trial

- **WHEN** a rule the owner recorded long ago is put on trial with a new deadline
- **THEN** a dream pass before that deadline leaves it on trial

#### Scenario: The owner extends the trial

- **WHEN** the owner sets a later deadline during the trial and another machine, which has not read it, refreshes the rule
- **THEN** the rule keeps the owner's deadline

### Requirement: The repair of rule states settles

The content repair that copies the state of a rule to where the pages read it SHALL NOT write a copy that is there already, or one that a record of the owner's outranks. It SHALL list such a rule as work for the owner. Once nothing new is to be copied, a further pass SHALL write no record.

#### Scenario: A rule the owner rejected where the pages read

- **WHEN** the owner rejected a rule in the shared part and brought it back in the private part, and a pass retired it again there
- **THEN** repeated passes of the repair write nothing more after the first that changed something, and the rule is listed as the owner's work
