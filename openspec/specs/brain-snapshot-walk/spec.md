# brain-snapshot-walk Specification

## Purpose

State how a snapshot of the brain lists a tree that changes under it: a lock or temporary file that vanishes does not fail the snapshot, and no content is missed.

## Requirements

### Requirement: A snapshot survives a transient file that vanishes and misses no content

A Brain snapshot SHALL NOT fail because a lock or the temporary file of an atomic write vanished under it. When another entry, or one named like a lock, vanishes while the tree is listed, it SHALL list again, up to three such listings; when an empty lock is gone as the archive reads it, it SHALL list and archive again, up to three archive runs, counted apart. A content file that does not settle, is gone once listed, or cannot be read SHALL fail the snapshot, which SHALL name the path.

#### Scenario: A lock is released while the tree is archived

- **WHEN** a lock that was listed, because it was empty or could not be read then, is gone when the archive reads it
- **THEN** the tree is listed again and the snapshot succeeds without it

#### Scenario: Locks vanish during every listing

- **WHEN** entries named like a lock vanish between the listing of their folder and their own look
- **THEN** the tree is listed again, since one may be a page of that name that was renamed
- **AND** after the third listing the snapshot succeeds without them

#### Scenario: Locks vanish during the listings and before the archive

- **WHEN** locks vanished during the first two listings, and an empty lock of the third is gone when the archive reads it
- **THEN** the tree is listed again and the snapshot succeeds without them

#### Scenario: A page is renamed while the tree is listed

- **WHEN** the listing of a folder names a page that was renamed before it was looked at
- **THEN** the archive holds the page under its new name, a page named like a lock included

#### Scenario: A content file vanishes before it is archived

- **WHEN** a listed page is gone when the archive reads it
- **THEN** the snapshot fails and names the page
