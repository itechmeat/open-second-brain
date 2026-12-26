# note-links Specification

## Purpose

How the links between notes are listed in both directions and followed from one note to another, within what the caller may read.

## Requirements

### Requirement: Linked notes in both directions

`brain_note_links` with `path` SHALL answer with the notes linked to that note by the links the search index resolves: one row for each note, with its directions `outgoing`, `incoming` or both, sorted by path, and the total of all of them. At most 50 rows SHALL be returned, up to 200 on request. A link of a note to itself is no row.

#### Scenario: Out and in

- **WHEN** Alpha links to Beta, and Delta links to Alpha
- **THEN** the answer for Alpha holds Beta as `outgoing` and Delta as `incoming`

#### Scenario: Both ways

- **WHEN** two notes link to each other
- **THEN** the row holds both directions and counts once

#### Scenario: No links

- **WHEN** the note exists and nothing is linked to it
- **THEN** the list is empty and the total is 0

#### Scenario: More rows than the limit

- **WHEN** a note has 60 linked notes and no limit is sent
- **THEN** the first 50 by path are returned and the total is 60

### Requirement: How a note is named

`path` and `to` SHALL accept the path of a note in the vault, with or without `.md`, or its file name when only one note the caller may read has it. A name that is the path of a readable note, with or without `.md`, SHALL mean that note, also when other notes share its file name. The composition of the letters SHALL make no difference. An unknown name SHALL be refused by name. Any other file name that several readable notes share SHALL be refused, with the request for the path.

#### Scenario: An unknown note

- **WHEN** no note has that name
- **THEN** the call is refused and names it

#### Scenario: One name, two notes

- **WHEN** the caller may read `a/Plan.md` and `b/Plan.md` and asks for `Plan`
- **THEN** the call is refused and asks for the path

#### Scenario: A note at the root of the vault

- **WHEN** the caller may read `Plan.md` and `a/Plan.md` and asks for `Plan`
- **THEN** the answer is that for `Plan.md`

#### Scenario: Letters composed or not

- **WHEN** the name of a note holds an accented letter and the caller sends it as a letter and a mark
- **THEN** the answer is that for the note

#### Scenario: No index

- **WHEN** the vault has no search index
- **THEN** the call is refused and names the command that builds one

### Requirement: The shortest chain

With `path` and `to` the tool SHALL return the shortest chain of links between the two notes, of at most six steps, following a link in either direction and naming the direction of each step. Among chains of equal length it SHALL return the one whose paths come first in order.

#### Scenario: A step against the link

- **WHEN** Alpha links to Beta, and Gamma links to Beta
- **THEN** the chain from Alpha to Gamma is Alpha, Beta, Gamma with the steps `outgoing` and `incoming`

#### Scenario: Two chains of the same length

- **WHEN** two chains of two steps exist
- **THEN** every call and every machine with the same notes returns the same one

#### Scenario: Not connected

- **WHEN** no chain of at most six steps exists
- **THEN** the answer is `connected: false` with `max_hops: 6` and without a chain

#### Scenario: The same note twice

- **WHEN** `path` and `to` mean one note
- **THEN** the chain holds that note alone and has 0 steps

### Requirement: What the caller may not read is not there

Rows, directions, totals, chains and refusals SHALL be the ones of the graph that holds only the notes the caller may read. A question for an unreadable note SHALL be refused with the words for an unknown one.

#### Scenario: A hidden link partner

- **WHEN** a note a remote caller may not read links to Alpha
- **THEN** it is in no row and not in the total

#### Scenario: A question for a hidden note

- **WHEN** a remote caller asks for a note it may not read, as `path` or as `to`
- **THEN** the refusal is the one for a name no note has

#### Scenario: A hidden note with the same file name

- **WHEN** two notes share a file name and the caller may read one of them
- **THEN** the name means that one, and nothing says that there is another

#### Scenario: The only chain leads through a hidden note

- **WHEN** a remote caller asks for that chain
- **THEN** the answer is byte-identical to that for two notes with no chain

#### Scenario: A longer way that is open

- **WHEN** the shortest chain leads through a hidden note and a longer one does not
- **THEN** the longer one is returned and nothing says that a shorter one exists

#### Scenario: A note deleted after the last index run

- **WHEN** a linked note is in the index and no longer in the vault
- **THEN** it is in no row and in no chain, at any reach

### Requirement: A written name means a note the caller may read

A link SHALL be resolved over the notes that are there for the caller, by the rules of the search index, so that a hidden or deleted note neither takes a link from another note nor makes a name ambiguous.

#### Scenario: A hidden note with the name of an open one

- **WHEN** Alpha links to `[[Plan]]`, `a/Plan.md` is open and `b/Plan.md` is hidden from a remote caller
- **THEN** the row of `a/Plan.md` is the one the caller would get if `b/Plan.md` did not exist

#### Scenario: Two open notes with one name

- **WHEN** both are open to the caller
- **THEN** the link is ambiguous and gives no row, as in the search index

#### Scenario: An alias in a private part of the front matter

- **WHEN** Echo declares an alias inside a private region of its front matter and Alpha links to that alias in open text
- **THEN** a remote caller gets no row for it, and a local one does

### Requirement: A link in private text is private

For a caller below local reach a link SHALL count only when it stands in the present text of its page outside the private regions, or in the open part of the front matter of that page. Two notes that link to each other SHALL be shown with the open direction alone when the other one is private.

#### Scenario: The link stands only in a private region

- **WHEN** Gamma links to Echo only inside a private region
- **THEN** a remote caller gets no row for Echo and no chain over that link, and a local one does

#### Scenario: The link stands in both

- **WHEN** Gamma links to Echo in private and in open text
- **THEN** a remote caller gets the row

#### Scenario: One of two directions is private

- **WHEN** Gamma links to Echo in open text and Echo links to Gamma in a private region only
- **THEN** a remote caller sees `outgoing` alone, in the row of Echo and in a step of a chain
