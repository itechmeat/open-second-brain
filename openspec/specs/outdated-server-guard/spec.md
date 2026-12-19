# outdated-server-guard Specification

## Purpose

A long-lived server of a checkout install of Open Second Brain refuses a write once a shipped path under the source or hook folders that it started with is gone from the list of shipped paths, with the refusal and the mark it gives for another version. An added path, a changed size line, a reordered list, a removed path outside those folders and a list that cannot be read count as unchanged, reads are not checked, and a plugin cache is judged by its install record and version folder.

## Requirements

### Requirement: A server of a checkout refuses a write once a path it started with is gone

A long-lived server that runs from a checkout SHALL remember at its start the set of paths under `src/` and `hooks/` that the list of shipped paths at its code root names, ignoring lines that start with `#` or `?`. At the look it makes before a write it SHALL be outdated only when a remembered path is missing from the current list, with the refusal and the mark it gives for another version. A list that cannot be read SHALL count as unchanged.

#### Scenario: Files moved under a running server

- **WHEN** a server started from a checkout, a pull then moved shipped source files without changing the version, and the server is asked to write
- **THEN** it refuses that write and every later one with the message to restart the session

#### Scenario: An ordinary update

- **WHEN** the current list differs from the one at the start only by added paths, by its size lines or by the order of its lines
- **THEN** the server is not outdated for that reason

#### Scenario: A path outside the source

- **WHEN** a path that is under neither `src/` nor `hooks/` left the list
- **THEN** the server is not outdated for that reason

#### Scenario: A list that cannot be read

- **WHEN** the list is missing, is a link, exceeds 1 MiB, or no set was remembered at the start
- **THEN** the server is not outdated for that reason, and the next look comes a minute later

#### Scenario: A plugin cache

- **WHEN** the server runs from a plugin cache
- **THEN** it is judged by its install record and version folder, as before

#### Scenario: The digest of the whole list

- **WHEN** a build compares the bytes of the whole list and only a size line changed
- **THEN** the test of an ordinary update fails, because that build refuses a session that works

### Requirement: Reads are not checked for a changed tree

The guard SHALL NOT read the list at a read, and the product SHALL NOT promise that a server started before a relocation keeps working: a read that loads a moved file lazily MAY fail with a load error until the session restarts, and the documentation of the refusal SHALL say that the session is restarted after such a pull.

#### Scenario: A read after the pull

- **WHEN** the server is asked to read after source files moved under it
- **THEN** no list is read, and a route that loads a moved file lazily fails until the session restarts

#### Scenario: A server older than the guard

- **WHEN** a server started from code that remembers no set
- **THEN** it refuses nothing for a changed tree, and only a restart protects it
