# Spec Delta

## ADDED Requirements

### Requirement: An import puts no file over a later text of the store

An import or a migration SHALL NOT let a file replace a page, a rule or the pinned context whose text was written in the store after the file, nor one that never came from a file.

#### Scenario: A file that was never imported

- **WHEN** a page was written in the store and a machine imports another text from a file at its path
- **THEN** the page keeps the text of the store, whatever the time of the file and whoever wrote it

#### Scenario: A file edited after the text of the store

- **WHEN** the store took the page from its file before, and the file was edited after the page was rewritten in the store
- **THEN** the page has the text of the file

#### Scenario: A page that is not in the store

- **WHEN** the store holds nothing of a page
- **THEN** the page has the text of the file

### Requirement: A removal by a person keeps its force

An import SHALL NOT bring back a page that a person removed in the store. A page an agent removed SHALL come back only with a file written after the removal.

#### Scenario: A left file that records a decision of a person

- **WHEN** a person removed the page and a file at its path is imported
- **THEN** the page stays removed

### Requirement: The older text is kept and named

The text of such a file SHALL be in the store once, as an earlier version, and the result SHALL name the file. A later import SHALL NOT take it in again.

#### Scenario: The report

- **WHEN** `o2b brain migrate-store` imports such a file
- **THEN** its report and `older_than_store` of its JSON name the path, and a second run imports nothing
