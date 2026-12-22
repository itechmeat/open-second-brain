# Spec Delta

## ADDED Requirements

### Requirement: A snapshot survives a transient file that vanishes and misses no content

A Brain snapshot SHALL NOT fail because a lock or the temporary file of an atomic write vanished while it was taken. When any other entry vanishes between the listing of its folder and its own look, the snapshot SHALL list the tree again, and SHALL fail with the path when that does not settle. A content file that is gone once it was listed, or that cannot be read, SHALL fail the snapshot.

#### Scenario: A lock is released while the tree is archived

- **WHEN** a lock that was listed, because it was empty or could not be read then, is gone when the archive reads it
- **THEN** the tree is listed again and the snapshot succeeds without it

#### Scenario: A page is renamed while the tree is listed

- **WHEN** the listing of a folder names a page that was renamed before it was looked at
- **THEN** the archive holds the page under its new name

#### Scenario: A content file vanishes before it is archived

- **WHEN** a listed page is gone when the archive reads it
- **THEN** the snapshot fails and names the page
