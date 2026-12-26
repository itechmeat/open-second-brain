# search-window-carry Specification

## Purpose

How notes from before a dated search are listed beside its results.

## Requirements

### Requirement: Earlier notes are listed beside a dated search

A search with a start date SHALL list under `before_window`, apart from its results, at most three pages that its text search found, that its other filters admit, that are dated before the start, and that declare no end before it. Each entry SHALL give path, title, date and the source of the date, newest first. The results and their order SHALL be the same as without the list. An empty list SHALL be left out.

#### Scenario: A price from March

- **WHEN** a note of March holds a price and names no end, and the search asks for April
- **THEN** the note is listed under `before_window` with its date and is not among the results

#### Scenario: The value ended

- **WHEN** the same note declares `valid_until` on 20 March
- **THEN** it is not listed

#### Scenario: No start date

- **WHEN** a search has only an end date or none
- **THEN** the answer has no `before_window`

#### Scenario: Several vaults

- **WHEN** two vaults each hold three such notes
- **THEN** the list holds the newest three, each with its vault

### Requirement: What is not listed before the window

A page among the results, a page that names a successor, a page the enforcing trust gate refuses and a page whose declared validity cannot be read SHALL NOT be listed under `before_window`.

#### Scenario: A page that is a result as well

- **WHEN** the note of March is left out by the dates and comes back over a link of a note of April
- **THEN** it is a result and not an entry

#### Scenario: A withheld note

- **WHEN** the note of March is withheld from the caller
- **THEN** the answer is the same as if the note did not exist, its warnings included

### Requirement: A dated search names only pages the caller may read

The list and the warnings of a dated search SHALL name no page that is withheld from the caller. For a caller on another machine a page with a private region SHALL NOT be listed, and no warning SHALL name it.

#### Scenario: A withheld page outside the window

- **WHEN** a page withheld from the caller is dated in its text before the asked window
- **THEN** no result, no entry and no warning names it

#### Scenario: A private date outside the window

- **WHEN** a caller on another machine asks with a window, and a page is dated outside it by a date in a private region
- **THEN** no entry and no warning names the page
