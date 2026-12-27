# search-hit-provenance Specification

## Purpose

What a search hit says about where in its page the match stands and when its text is from.

## Requirements

### Requirement: A hit names the section of its match

`o2b search query` and `brain_search` SHALL give each row and card the path of headings above the place where the match stands. When a chunk was found without any word of the query in it, the path SHALL be the one all text of the chunk shares. An empty path SHALL be left out. The path SHALL hold at most 240 characters and SHALL lose its front first.

#### Scenario: One chunk holds two sections

- **WHEN** a chunk holds `Setup > Install` and `Setup > Usage` and the word stands under `Install`
- **THEN** the hit names `Setup > Install`

#### Scenario: A line in a code fence looks like a heading

- **WHEN** a line that starts with `#` stands inside a code fence above the match
- **THEN** it is no part of the path

#### Scenario: A heading is private

- **WHEN** a caller on another machine finds a note in which a heading above the match lies inside a private region
- **THEN** the path does not hold that heading

#### Scenario: The match is private

- **WHEN** the words of the query stand in a chunk only inside a private region and the caller is on another machine
- **THEN** the path is the one all text of the chunk shares

#### Scenario: A private authoring time

- **WHEN** a page states its `authored_at` inside a private region and a caller on another machine finds it
- **THEN** its score and its order are those of a page that states no authoring time

### Requirement: An expand returns one section on request

`o2b search expand` and `brain_search_expand` SHALL accept `section` with a heading path as a card gives it, and SHALL then return the text of that section with its subsections only. When the note has the path more than once, the sections that touch the chunk SHALL be meant, all of them. An unknown path SHALL be refused by name. Without `section` the answer SHALL be byte-identical to the one before.

#### Scenario: One of two neighbours

- **WHEN** a hit in `Setup > Install` is expanded with that section
- **THEN** the answer holds the text of `Install` and nothing of `Usage`

#### Scenario: One chunk holds the path twice

- **WHEN** a chunk holds two sections named `Log > Notes` and its hit is expanded with that path
- **THEN** the answer holds the text of both

#### Scenario: The section is not in the note

- **WHEN** `section` names a heading the note does not have
- **THEN** the call is refused, names the path, and returns no text of the note

#### Scenario: A cut path

- **WHEN** a card gives a path that lost its front to the length limit
- **THEN** an expand with that path returns the section

### Requirement: A hit says when it is from and how that is known

Each row and card SHALL carry `filed`, `authored` and, when a content date is known, `content`, each with the name of its source. `filed` SHALL be the `created_at` of the note and otherwise the time of the file, named as such; for a record of the brain store it SHALL be the time of the record. `authored` SHALL be the word `unknown` when nothing states it. No date SHALL be guessed from a file name or from another date.

#### Scenario: An ordinary note

- **WHEN** a note has neither `created_at` nor `authored_at`
- **THEN** `filed` is the time of the file with the source `file_time`, and `authored` is `unknown`

#### Scenario: A note about an earlier day

- **WHEN** a note created in April declares a date in March
- **THEN** `filed` is in April with the source `created_at`, and `content` is in March with the source `date`

### Requirement: Hooks receive what they received

A search that does not ask for these details SHALL return an answer without them, and an answer cached for the one SHALL NOT be served to the other.

#### Scenario: The same query from a hook and from the command line

- **WHEN** a hook and then the command line send the same query
- **THEN** only the answer of the command line holds the section and the dates

### Requirement: A date out of a private region stays on the machine

For a caller on another machine a page that holds a private region SHALL give only the dates its front matter states outside the regions at that moment. A content date read from its text SHALL be left out.

#### Scenario: The date stands in the private region

- **WHEN** a page names 3 March only inside a private region and a caller on another machine finds the page
- **THEN** the hit has no `content` date, and the same search on the owner's machine names 3 March with the source `body`

#### Scenario: A date of the front matter is private

- **WHEN** a page declares `created_at` inside a private region of its front matter and `date` outside it, and a caller on another machine finds the page
- **THEN** `filed` is the time of the file, and `content` is that `date`
