# store-connection Specification

## Purpose

How a machine whose vault is linked to a store says so, so that no command starts a second store beside the first one unnoticed.

## Requirements

### Requirement: No command hides a store behind a new folder

On a machine that has not recorded that it uses the brain store, a command SHALL NOT create the `Brain/` folder of a vault whose brain is in a store. A vault with a `Brain/` folder SHALL keep the behaviour it had.

#### Scenario: The list of pages

- **WHEN** `o2b index` runs on a vault without a `Brain/` folder
- **THEN** it writes nothing, says that there is no index file for this form of memory and exits 0

#### Scenario: Setting up a vault whose brain is in the store

- **WHEN** `o2b brain init` runs on a vault without a `Brain/` folder, and its store holds records or another machine has recorded that it uses the store
- **THEN** it creates nothing, names `o2b init --vault` and exits 1

#### Scenario: A store that cannot be read

- **WHEN** `o2b brain init` runs on such a vault and the store has not arrived in full or cannot be read
- **THEN** it creates nothing, names the reason and exits 1

#### Scenario: Connecting a second machine

- **WHEN** `o2b brain migrate-store` runs on a vault whose files have already left it for the store
- **THEN** the machine uses the store, and no `Brain/` folder is made

#### Scenario: A vault folder that is not there

- **WHEN** `o2b brain migrate-store` runs on a machine that has not recorded its store, and the vault folder is missing, for example on a disk that is not mounted
- **THEN** it changes nothing, says that the folder is not there and exits 1

### Requirement: A machine that left its store is told the way back

The doctor SHALL name a machine whose vault has a store with records it does not read, and the command it names SHALL bring the machine back to them. No file of the user SHALL be deleted on the way.

#### Scenario: A folder with nothing but the index file

- **WHEN** the doctor runs on a machine that has not recorded its store, and `Brain/` holds only `_INDEX.md` while the store holds records
- **THEN** it reports `store-set-aside` with `o2b brain migrate-store`, and after that command the records are found again and what was written to files meanwhile is imported

#### Scenario: A machine not yet connected

- **WHEN** the vault has no `Brain/` folder and a store, and the machine has not recorded that it uses it
- **THEN** the doctor reports `store-not-connected` with `o2b init --vault`, and not `o2b brain init`
