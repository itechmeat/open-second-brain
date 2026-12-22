# Spec Delta

## ADDED Requirements

### Requirement: A snapshot survives a transient file that vanishes and misses no content

A Brain snapshot SHALL NOT fail because a lock or the temporary file of an atomic write vanished while the tree was listed. When any other entry, or a lock listed before it held anything, vanishes under the snapshot, it SHALL list the tree again, up to three listings in all, and SHALL fail when that does not settle. A content file that is gone once it was listed, or that cannot be read, SHALL fail the snapshot. The failure SHALL name the path.

#### Scenario: A lock is released while the tree is archived

- **WHEN** a lock that was listed, because it was empty or could not be read then, is gone when the archive reads it
- **THEN** the tree is listed again and the snapshot succeeds without it

#### Scenario: Locks vanish during every listing

- **WHEN** entries named like a lock vanish between the listing of their folder and their own look
- **THEN** the tree is listed again, since one may be a page of that name that was renamed
- **AND** after the third listing the snapshot succeeds without them

#### Scenario: A page is renamed while the tree is listed

- **WHEN** the listing of a folder names a page that was renamed before it was looked at
- **THEN** the archive holds the page under its new name, a page named like a lock included

#### Scenario: A content file vanishes before it is archived

- **WHEN** a listed page is gone when the archive reads it
- **THEN** the snapshot fails and names the page
