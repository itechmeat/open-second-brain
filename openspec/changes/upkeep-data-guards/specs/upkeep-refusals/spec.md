## ADDED Requirements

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
