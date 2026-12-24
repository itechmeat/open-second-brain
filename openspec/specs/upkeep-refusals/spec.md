# upkeep-refusals Specification

## Purpose

State how the upkeep commands refuse a frozen vault, an unreachable source and an incomplete scan, and that they name what they pass over.

## Requirements

### Requirement: A frozen vault is refused in one line

`o2b brain lint --consolidate --apply` and `o2b brain payload gc --apply` SHALL answer a frozen vault with one error line that names the freeze, and exit 1.

#### Scenario: Frozen vault

- **WHEN** either command runs on a frozen vault
- **THEN** the error output holds the refusal and no stack trace

### Requirement: A source that cannot be reached is not gone

The system SHALL treat a recorded source as gone only when nothing is at its path. One that cannot be examined SHALL count as unreadable, and the page derived from it SHALL NOT be archived as orphaned.

#### Scenario: Source in a closed folder

- **WHEN** the folder of a page's only source may not be entered
- **THEN** the page is stale, not orphaned

### Requirement: An incomplete reference scan refuses the apply

The system SHALL name the pages and folders a scan for inbound links could not read, and SHALL refuse to delete, move, rename, archive or merge a page while there is one. Below full reach the refusal SHALL name no place.

#### Scenario: Delete with an unreadable page

- **WHEN** a note is deleted with `--expect` and a page that may link to it cannot be read
- **THEN** the delete is refused with `reference_scan_incomplete` and the note stays

### Requirement: A page that is passed over is named

The backfill of `authored_at` SHALL name each page it could not read or change safely, with the reason. The session reference repair SHALL report such a page as `skip-unsafe`, not as changed.

#### Scenario: Page that is not UTF-8

- **WHEN** either command meets a page that is not valid UTF-8
- **THEN** the page stays as it is and the report names it
