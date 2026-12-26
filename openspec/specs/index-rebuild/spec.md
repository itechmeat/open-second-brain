# index-rebuild Specification

## Purpose

What a rebuild of the search index may cost: stored embeddings, the money for computing them again, and searches that run beside it.

## Requirements

### Requirement: A rebuild never costs the only good copy of stored embeddings

A rebuild of the search index SHALL remove a previous index only when another index that passes its check and stays where it is holds at least as many stored embeddings. The index being built SHALL NOT count before it is live, and an index whose stored embeddings cannot be counted SHALL stay.

#### Scenario: Two previous indexes, one of them outweighed

- **WHEN** both names for a previous index are taken and one of the two holds no more stored embeddings than another sound index
- **THEN** the rebuild removes that one and finishes without a step by hand

#### Scenario: The swap fails

- **WHEN** the new index cannot be put in place
- **THEN** every stored embedding that a sound index held before the rebuild is still held by one

#### Scenario: A damaged live index goes away while the rebuild waits for a search

- **WHEN** no name for a previous index is free after the wait
- **THEN** the rebuild is refused and neither previous index is touched

### Requirement: A rebuild that cannot be put in place is refused before it computes embeddings

When both names for a previous index are taken and neither index may go, the rebuild SHALL be refused before it builds, with the command that frees a name. `o2b search status` SHALL name the same command. Only what the swap alone can find out MAY refuse the rebuild later.

#### Scenario: Neither may go

- **WHEN** `o2b search reindex --embeddings` runs in that state
- **THEN** no text is sent to the embedding provider, nothing is removed, and after the named `o2b search set-aside` command the rebuild succeeds

### Requirement: A search and a rebuild do not break each other

A read SHALL NOT create the index file, and SHALL NOT be answered from an index that was replaced under it. A search that runs during a swap SHALL NOT stop the rebuild on Linux and macOS.

#### Scenario: A search opens the index as the swap happens

- **WHEN** the file is exchanged between the opening and the first statement of the search
- **THEN** the search is answered from the new index, and the rebuild finishes

#### Scenario: An indexing command after a killed rebuild

- **WHEN** a rebuild was killed after it moved the live index aside, and an indexing command runs
- **THEN** the previous index comes back before the command writes
