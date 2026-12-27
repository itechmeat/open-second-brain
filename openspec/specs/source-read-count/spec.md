# source-read-count Specification

## Purpose

How an ingest checks the number of lines its caller says it has read.

## Requirements

### Requirement: A short read is refused

`brain_ingest_source` SHALL take `lines_read`, a whole number. The length SHALL be measured by the product on the text the caller is delivered: the file at local reach, the file without its parts marked private below it. It is the number of line feeds, plus one for a last line without one. A count below the length, and a count of zero for a file that holds a line, SHALL be refused before anything is written, with both numbers.

#### Scenario: Read in full

- **WHEN** a file of 400 lines is taken in with a count of 400
- **THEN** it is stored and recorded as done, and the page states the count

#### Scenario: Read in part

- **WHEN** the count is 250
- **THEN** the ingest is refused, names 250 and 400, every file of the vault and the store is as before, and the next batch plan offers the file

#### Scenario: A part the reader is not given

- **WHEN** a caller below local reach reads a file from which a private part was taken out and gives the number of lines it got
- **THEN** the count is accepted

#### Scenario: A private part read at local reach

- **WHEN** a file with a part marked private is taken in at local reach with the count of all its lines
- **THEN** the count is accepted and answered, and the page does not state it, since it would tell how long the part is

#### Scenario: The file changes during the ingest

- **WHEN** the file grows after its length was measured
- **THEN** the page states no count, or, when the file grew after the page was made, a count that stands for the counted bytes alone, and the next batch plan offers the file

### Requirement: A missing count changes nothing

An ingest without a count SHALL behave as before, and its page SHALL state none.

#### Scenario: A caller of today

- **WHEN** an ingest names no count
- **THEN** it is accepted, and the page has no line about one

### Requirement: A count needs lines to count

A count for an address, for a file that is absent, for one the caller may not read, for one larger than an ingest reads whole, or for a format without lines SHALL be refused as not countable. The answer SHALL not tell an absent file from one the caller may not read.

#### Scenario: A private file from below local reach

- **WHEN** a caller below local reach gives a count for a private file, and another for a file that does not exist
- **THEN** both answers have the same words, apart from the path the caller gave
