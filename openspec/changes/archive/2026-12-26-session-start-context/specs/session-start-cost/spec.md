# session-start-cost Specification Delta

## Purpose

What the start of a session may cost, and that a cheaper reading returns the same records.

## ADDED Requirements

### Requirement: The search for the last dream digest lists the log folder once

On a brain of day files the search for the newest dream digest that changed something SHALL list the log folder once, however many days it walks, and SHALL find the digest a search with a fresh listing for every day finds, for any set of day files of any number of devices.

#### Scenario: Many quiet days
- **WHEN** the newest digest that changed something is 60 day files back
- **THEN** the folder is listed once and that digest is found

#### Scenario: An older day from another device
- **WHEN** another device delivers a day file older than days already seen, with the newest digest that changed something
- **THEN** the next start finds that digest

### Requirement: Cheaper reads return the same records

A read of the store that is made cheaper for a session start SHALL return the same records, in the same order, with the same unreadable shards, and SHALL leave the same receive floor for every store as before.

#### Scenario: Two stores in one process
- **WHEN** one process reads two stores in turn
- **THEN** each keeps a receive floor of its own

### Requirement: A session start does not wait for the view

The hook that keeps the human view current SHALL decide at a session start whether a pass is due and SHALL leave the pass to a process of its own. The pages SHALL be the bytes a pass in place writes. Two sessions that start together SHALL start one pass, and a start within the hour SHALL start none. The process SHALL end before another one may take the view's lock for abandoned. Its failures SHALL be recorded in the hook audit.

#### Scenario: A pass is due
- **WHEN** a session starts on the device that writes the view and the last pass is older than an hour
- **THEN** the hook returns without rendering a page and the pages appear with the bytes a pass in place writes

#### Scenario: The store is too large for one pass
- **WHEN** the pass is still reading the store at its ceiling
- **THEN** it ends there, writes no page, lets the view's lock go and is recorded in the hook audit

#### Scenario: Two starts at once
- **WHEN** two sessions start together and a pass is due
- **THEN** one pass is started

#### Scenario: Within the hour
- **WHEN** the last pass was started ten minutes ago
- **THEN** no process is started
