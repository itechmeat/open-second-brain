# source-staleness Specification

## Purpose

How a source page whose document has changed since it was read is found and reported.

## Requirements

### Requirement: A changed source is reported

The default hygiene sweep SHALL report every distillation and every source page whose source no longer has the digest the page carries, with the page, the source, the digest on the page and the digest of the file. At local reach a source that is gone SHALL be reported as missing, not as changed. Nothing SHALL be changed by the sweep.

#### Scenario: One of each

- **WHEN** of three sources one has changed by a byte, one was removed and one is as it was
- **THEN** the first is reported as changed with both digests, the second as missing, the third not at all

### Requirement: A page that cannot be checked is not called fresh

Source pages without a digest whose source is a trusted file of the vault that a remote caller may read whole SHALL be counted in one finding that says how they get one. A page whose source is over the limit of the ingest, cannot be read, is held as a record of the store or lies past the bound of a sweep SHALL be counted there as not checked, and so SHALL a source page without a digest whose source is private in whole or in part. A page about an address SHALL be counted nowhere.

#### Scenario: Pages of an earlier version

- **WHEN** twelve pages of files in the vault were written before this change
- **THEN** one finding names the number twelve, and after an ingest of one of them the number is eleven

### Requirement: The digest follows the read

A source page SHALL carry the digest of the whole file when the ingest reads a trusted file of the vault, also when the file is too large for the archive. The archive step SHALL add none for a source a remote caller may not read, whole or in part.

#### Scenario: A private source

- **WHEN** a private file, or a file that holds a part marked private, is taken in at local reach
- **THEN** the archive step adds no digest to its page

### Requirement: The sweep tells only what the caller may read

A page the caller may not read SHALL not be named or counted. For a page whose source the caller may not read, whole or in part, the sweep SHALL say nothing and count nothing, and a missing source SHALL get the same silence. A caller below local reach SHALL get no digest.

#### Scenario: A private source from below local reach

- **WHEN** the source of a readable page is private and has changed
- **THEN** a caller below local reach gets no finding about the page, and the answer is the one it gets when the source has not changed

### Requirement: Two pages of one source are reported

Two source pages of one file of the vault, compared by the identity of the source, SHALL be reported together with both paths, and SHALL not be merged.

#### Scenario: A double of an earlier version

- **WHEN** pages for `Articles/a.md` and `./Articles/a.md` exist
- **THEN** one finding names both
