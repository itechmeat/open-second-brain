# rule-restore Specification

## Purpose

How rules that an earlier nightly pass retired by mistake are found and brought back.

## Requirements

### Requirement: Only a retirement made without what the pass had not seen is restored

The restore SHALL cover a rule only when the pass retired it and the brain holds a use, dated not after the retirement, or a deadline the owner moved past it, with which the pass would not have retired it. For a rule retired as unused that use SHALL be later than the last one the retirement recorded. For a trial that ended it is a use that applied the rule and is dated not after the deadline, or a deadline that now lies after the retirement.

#### Scenario: A use from another machine

- **WHEN** the pass retired a rule as unused and a use dated a week before that pass arrives afterwards
- **THEN** the preview lists the rule as restorable and names that use

#### Scenario: The pass knew the use

- **WHEN** the only use is the one the pass counted
- **THEN** the rule is not listed

#### Scenario: A longer window since

- **WHEN** the window was made longer after the retirement and no other use arrived
- **THEN** the rule is not listed

#### Scenario: A late use that broke the rule

- **WHEN** a late use says that a rule on trial was broken, and the pass would have retired it for that
- **THEN** the rule is not restored

#### Scenario: A use after the retirement

- **WHEN** a rule was retired as unused and is used a day later
- **THEN** the rule is not listed

#### Scenario: A trial that was used in time

- **WHEN** a trial ended, and a use that applied the rule and is dated before the deadline arrives afterwards
- **THEN** the rule can be restored, and it returns confirmed

#### Scenario: A deadline the owner moved

- **WHEN** the owner moved the deadline of a trial past the time at which the pass retired it, and that change arrives afterwards
- **THEN** the rule can be restored

### Requirement: What the owner or another rule ended stays ended

The restore SHALL never cover a rule whose rejection or retirement by the owner this machine holds, nor one that was merged, contradicted, replaced or removed.

#### Scenario: A rejected rule

- **WHEN** the owner rejected the rule and a use arrives later
- **THEN** the rule is not restored

#### Scenario: A rejection that arrives late

- **GIVEN** the owner rejected the rule on another machine before the restore
- **WHEN** the rejection arrives after it
- **THEN** the rule stays restored and keeps the reason of the rejection, and the owner rejects it once more

### Requirement: Unclear cases are shown and left alone

A rule retired for violations or as outdated, one whose evidence holds a use that says it is outdated, and a trial used only after its deadline SHALL be listed as needing a decision and SHALL not be restored by this command.

#### Scenario: A use after the deadline

- **WHEN** a trial ended and the rule was used a day later, before the pass
- **THEN** the preview lists it as needing a decision, and an apply leaves it retired

### Requirement: An apply follows its preview

Without `--apply` the command SHALL write nothing. With it, it SHALL need the hash of a preview, compute the plan again and refuse another hash. A rule whose retirement changed since SHALL be left alone and named.

#### Scenario: Rejected in between

- **WHEN** the owner rejects a listed rule after the preview
- **THEN** the apply is refused and nothing is written

#### Scenario: A part of the store cannot be read

- **WHEN** a partition cannot be read
- **THEN** the preview names it and the apply is refused

#### Scenario: A machine without the brain store

- **WHEN** the command runs where memory is kept as files
- **THEN** it is refused by name and nothing is written

#### Scenario: A run that stopped

- **WHEN** the run dies after the first of three rules
- **THEN** a new preview lists the other two

### Requirement: A rule returns as it was

A restored rule SHALL keep its id, words, time of creation, evidence, counters and partition, and SHALL have the status it had before; a trial that was used in time SHALL return confirmed. The restore SHALL not change who the words belong to, nor who may remove the rule. Its confirmation or trial SHALL begin at the time of the restore, and a trial SHALL run for at least one whole trial from there.

#### Scenario: A trial whose moved deadline is near

- **WHEN** a trial is restored whose deadline the owner moved to the day after the restore
- **THEN** it ends a whole trial after the restore

#### Scenario: The words of an agent

- **WHEN** the owner restores a rule an agent wrote
- **THEN** the words are still the agent's

#### Scenario: A private rule

- **WHEN** a private rule is restored
- **THEN** the shared partition holds none of its words

### Requirement: A new confirmation starts the window anew

The pass SHALL count the stale window from the later of the last use and the confirmation.

#### Scenario: An old use in the history

- **WHEN** a rule with a use from 200 days ago is restored and the pass runs a minute later
- **THEN** the rule stays

#### Scenario: An old trial

- **WHEN** a trial used in time 100 days ago is restored and the pass runs a minute later
- **THEN** the rule stays

#### Scenario: Not used afterwards

- **WHEN** nobody uses the restored rule for the whole window
- **THEN** the pass retires it again

### Requirement: Doctor names the command

Doctor SHALL count the rules the command would restore and name it, and SHALL say nothing when there are none. A caller below local reach SHALL be told nothing of it.

#### Scenario: One rule

- **WHEN** one rule is restorable
- **THEN** doctor reports one and `o2b brain rules restore`
