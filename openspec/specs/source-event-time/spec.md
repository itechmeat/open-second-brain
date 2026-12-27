# source-event-time Specification

## Purpose

How the original date of an ingested source is taken, kept and used by the search.

## Requirements

### Requirement: An ingest takes the original date

`brain_ingest_source` SHALL take `event_time`, a day as `YYYY-MM-DD` or a full ISO 8601 time, and SHALL keep it on the page apart from the time of the ingest. A value of another form, a day that does not exist, a time in the future and a date that is not before an end of validity the page keeps SHALL be refused by name before anything is written.

#### Scenario: An old article

- **WHEN** a source is taken in on 2026-12-19 with `event_time` 2023-05-02
- **THEN** the page carries both dates, each under its own name

#### Scenario: A malformed date

- **WHEN** `event_time` is `May 2 2023`, `2023`, `2023-02-31` or lies in the future
- **THEN** the call is refused, names the argument and the accepted forms, and writes nothing

#### Scenario: A day that begins elsewhere

- **WHEN** `event_time` is a day that has begun in some time zone and not yet in UTC
- **THEN** it is accepted, and a day that has begun in none is refused

#### Scenario: No date

- **WHEN** the argument is absent
- **THEN** a new page carries no original date, and an older page keeps the one it has

#### Scenario: The page had ended

- **WHEN** the page of the source states an end of validity that has passed, and the source is taken in with a later date
- **THEN** the page states the new date and no end

### Requirement: Search knows the date of a brain page

A lane page or a signal that states its original date SHALL show it on a search hit and SHALL be judged by it in a time window, on a machine with a store as on one with files. A rule SHALL be judged by the time of its record, as before. A record that was in the index before this change and has not changed since MAY show its date only after its next write or a rebuild of the index.

#### Scenario: The window of its month

- **WHEN** the page of the old article is searched with a window of May 2023
- **THEN** it is found, with its date, and a window that ends in April 2023 does not find it

#### Scenario: A page outside the window

- **WHEN** a time window leaves out a page by a date the page states itself
- **THEN** the search does not warn about it as it does about an inferred date

#### Scenario: A date before 1970

- **WHEN** a page states a date up to 1970-01-01
- **THEN** a time window judges the page by it, and a hit does not show it

#### Scenario: A day that has not begun in UTC

- **WHEN** a page in a folder of files states a day that has not begun in UTC when the page is indexed
- **THEN** a hit may lack the date until the page is next written or the index is rebuilt

#### Scenario: A signal dated after its capture

- **WHEN** a date is added to a signal of a store after its capture
- **THEN** the signal is judged by the dates it was captured with

#### Scenario: A page without a date

- **WHEN** a page states none
- **THEN** it is found and judged as before
