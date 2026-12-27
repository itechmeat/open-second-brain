# vault-store-identity Specification

## Purpose

How a vault and its items are recognised across machines when a brain moves into its store, so that nothing is imported twice.

## Requirements

### Requirement: One rule tells the id of a vault

Every command that imports a vault into the store or writes its marker SHALL take the id of the vault from the same rule. When the rule finds no single answer and the store may hold records of this vault, the command SHALL import nothing, write no marker and name what to do.

#### Scenario: The marker is missing and the store lies in the vault

- **WHEN** `o2b brain init` or `o2b brain migrate-store` runs on such a vault, and the store names one id
- **THEN** that id is used, also when the vault was copied to another path or only the marks of the imported records have arrived

#### Scenario: The marker is missing and the store lies outside the vault

- **WHEN** the store holds the log of this vault
- **THEN** the command stops and names the file to copy and where a copy of it is

#### Scenario: The marker is missing and records of the store cannot be told

- **WHEN** the records of a store outside the vault have arrived only in part or cannot be read in full
- **THEN** `o2b brain init` writes no marker and names the way out for a vault the store does not hold

#### Scenario: The user is told the id

- **WHEN** `o2b brain init` takes an id from a record of an earlier migration
- **THEN** it prints the id and where it was recorded, `vault_id` under `--json`

### Requirement: An item of a vault is imported once

An import SHALL NOT write a second record for an item of the vault that the store on this machine already holds from an earlier import, whichever command or start runs it and on whichever machine the earlier import ran. Records that are in the store twice already SHALL stay as they are.

#### Scenario: An old folder comes back without its marker

- **WHEN** a `Brain/` folder returns to a vault that was migrated, and its marker is not in it
- **THEN** its lines are imported under the id the vault had, each item once, or not at all

### Requirement: A machine waits for a migration that began elsewhere

A machine that finds records or a log line of a migration another machine began, and no record of its end, SHALL wait and SHALL NOT migrate as the first machine. A command that waits SHALL say what it waits for and the way out when sync does not bring it.

#### Scenario: The imported records arrive first

- **WHEN** the marks of records another machine imported are in the store and its completion record is not
- **THEN** the machine waits, and it goes on once that record and the files it names are there

#### Scenario: Two machines began and both were stopped

- **WHEN** two machines of a vault were each stopped at any point of their migration, and sync has brought each the files of the other
- **THEN** a run that had imported goes before one that had not, of two that are equally far the older one goes on, and the other goes on after it

#### Scenario: The log arrives before the store

- **WHEN** a machine that was stopped before it imported anything has received the log of a machine that began to import, and not yet all files of its store
- **THEN** the machine waits, whichever of the two began first, and imports nothing the other one did

#### Scenario: The log arrives in part

- **WHEN** the log of the other machine ends in a line that is not whole, after the snapshot of its migration
- **THEN** the machine waits until the rest of the log is here
- **AND** a machine whose own log a crash left so ends that line, and of two such machines one goes on

#### Scenario: The log arrives up to the line of the snapshot

- **WHEN** the shards looked at of another machine name no migration, and the newest one ends in a cut line that agrees, as far as it goes, with the line a migration writes for its snapshot
- **THEN** the machine waits, says that this line may be the one that tells of a migration, and names what ends the line and how to retire a machine that is gone
- **AND** a machine whose own log a crash left so ends that line, and of two such machines one goes on

#### Scenario: The end of a log tells of no migration

- **WHEN** the shards of another machine name no migration, and the newest one is empty, cannot be read, ends in a whole line, or ends in a cut line that shows another event
- **THEN** a machine that has the store does not wait for that machine

#### Scenario: A machine is set up again before its records are back

- **WHEN** a machine that had migrated lost its vault folder and its local state, kept its device name, and has received the log and not yet the records of the store, and another machine imported too
- **THEN** it waits, also when it migrates by itself, and writes no imported record

#### Scenario: The clock was set right between two attempts

- **WHEN** the clock of a machine was wrong during its first attempt and right during the next one, and another machine was stopped too
- **THEN** one of the two goes on when it is resumed, and the other goes on after it

#### Scenario: The first machine is gone for good

- **WHEN** the migration stopped half way on a machine that will never sync again
- **THEN** the message names `o2b store device retire`, says to retire no other machine and why, and the migration goes on after that command
