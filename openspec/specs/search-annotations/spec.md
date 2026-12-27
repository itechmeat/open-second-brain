# search-annotations Specification

## Purpose

How the properties and the comments of notes are listed for a search, and what of them a caller on another machine is told.

## Requirements

### Requirement: The properties that can be filtered by are listed

`o2b search properties` and `brain_search_fields` with `list` set to `properties` SHALL list the front matter keys of the indexed notes the caller may see, with the number of pages, the types and the most frequent values with their counts. A smallest count and paging SHALL narrow the list and SHALL NOT change a count.

#### Scenario: A smallest count

- **WHEN** the same listing asks for values with at least three pages
- **THEN** only `done` is listed, with the count 3

#### Scenario: A withheld page

- **WHEN** one of the three pages is withheld from the caller
- **THEN** the count of `done` is 2, and nothing states that a page is missing

#### Scenario: A wrong argument

- **WHEN** the smallest count is not a positive whole number
- **THEN** the call is refused and names the argument

### Requirement: A listed count is the count of the filter

The count of a value in the list of properties SHALL equal the number of pages the property filter of a search admits for it, except that a note that was deleted since the last refresh or cannot be read SHALL NOT be counted.

#### Scenario: Two states

- **WHEN** three pages have `status: done` and two have `status: open`
- **THEN** the counts are 3 and 2, and a search filtered by each value returns those pages

#### Scenario: An edit before the next refresh

- **WHEN** a note was edited after the last refresh of the index and the owner's machine asks
- **THEN** the count of each value still equals the pages the filter of a search admits for it

### Requirement: A private value is not told to another machine

For a caller on another machine a value inside a private region of the front matter SHALL be neither listed nor counted, also where the property filter of a search admits its page. A value the index holds SHALL count for that caller only while the page states it outside its private regions. The state of the checkout a handoff records SHALL be neither listed nor counted for that caller.

#### Scenario: One of three pages hides its value

- **WHEN** three pages have `status: done`, one of them inside a private region of its front matter
- **THEN** the count of `done` is 3 on the owner's machine and 2 for a caller on another machine

#### Scenario: The index is older than the page

- **WHEN** a page was indexed with a `type` inside a private region and that line is gone since
- **THEN** a caller on another machine is not told that `type`

#### Scenario: A handoff records its checkout

- **WHEN** a handoff holds `workspace_device: dev-1`
- **THEN** that field and its value are listed on the owner's machine and not for a caller on another machine

### Requirement: The notes that carry a comment are listed

`o2b search comments` and `brain_search_fields` with `list` set to `comments` SHALL list path, line and text of every HTML comment that holds the given text, in the pages the caller may see. The first comment of a note that held none at the last refresh of the index SHALL be listed after the next one. A comment inside a code fence SHALL NOT be listed. For a caller on another machine a comment inside a private region SHALL NOT be listed.

#### Scenario: A mark in two of three notes

- **WHEN** two notes hold `<!-- review -->` and a third holds it in a code fence
- **THEN** exactly the two notes are listed, each with its line

#### Scenario: A comment over several lines

- **WHEN** a comment opens on line 4 and closes on line 9
- **THEN** it is listed once, with line 4

### Requirement: The tool bounds what it gives of a value

`brain_search_fields` SHALL give keys and values as plain data of the notes. A value over 512 characters SHALL be given by its first 512 with `cut` set to true.

#### Scenario: A summary in the front matter

- **WHEN** a note holds a `summary` of 600 characters
- **THEN** the listing gives its first 512 and says `cut`
