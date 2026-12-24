# topic-signal-lifecycle Specification

## Purpose

State how topic planning follows the lifecycle of the signals it reads: removed, rejected or private input leaves neither its text nor queued work behind.

## Requirements

### Requirement: Planning follows the lifecycle of a signal

Topic planning and its closed questions SHALL read the lifecycle records of a signal with its capture. A signal that was removed, rejected or marked as a tombstone SHALL be no candidate, and neither its text nor a milestone or an open question derived from it SHALL be asked about. A signal that any record of its history makes private SHALL be a private candidate, whichever partition holds its capture.

#### Scenario: A rejected signal

- **WHEN** the owner rejects a shared signal and topic planning runs
- **THEN** no work item is written for it and no decision provider is sent its text

#### Scenario: A signal made private after its capture

- **WHEN** a shared signal is made private by a later record and topic planning runs
- **THEN** its question is written to the private partition only, and a provider that may not see private records is not sent its text

### Requirement: The words of a topic belong to the topic

The title, the description and the goal of a topic SHALL follow the topic, not the signals they were worded from.

#### Scenario: A signal behind a topic is rejected

- **WHEN** a signal is rejected after a topic was created and worded from it
- **THEN** the topic keeps its title, its description and its goal

### Requirement: Queued work follows its input into private

The recheck of a shared work item SHALL treat an input that a private record now stands behind as a changed input, also when its text is the same. The item SHALL be replaced by one in the private partition, or cancelled on a device that does not hold that partition. This SHALL hold for the questions of topics, the wording of a topic and the rollup of facts.

#### Scenario: The item was planned before

- **WHEN** a signal is rejected or made private after a shared item was planned from it
- **THEN** the item is closed at the next take, and its text is not sent

#### Scenario: A fact made private

- **WHEN** a rule is made private after a shared rollup item named it
- **THEN** the item and the item of the rung above it become private
