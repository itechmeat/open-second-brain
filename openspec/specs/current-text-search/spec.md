# current-text-search Specification

## Purpose

That a search answers with the present text of a brain entry, and where an earlier text is still read as history.

## Requirements

### Requirement: A search answers with the current text of a brain entry

On a machine whose brain is in the store, a search and every answer built on it SHALL use of a page, a rule, a topic, the pinned context and a line of the human view only the text that a reader of the entry sees now. This SHALL hold for an index that was caught up and for one that was rebuilt.

#### Scenario: A page is rewritten

- **WHEN** a page is written again without a word it held, and the word is searched for
- **THEN** no version of the page is found, before and after a rebuild, and a word of the new text finds the page

#### Scenario: Only a part is changed

- **WHEN** a rule gets a new principle and keeps its scope
- **THEN** the old principle is not found and the scope still is

#### Scenario: A page is made private

- **WHEN** a shared page is written again as a private one
- **THEN** its earlier text is found by nobody, and its new text on this machine only

#### Scenario: An undo

- **WHEN** a change of a topic is undone
- **THEN** the text that holds again is found, and the text of the undone change is not

#### Scenario: A weaker author

- **WHEN** an agent writes a field that a person has set
- **THEN** the text of the person is found, and that of the agent is not

#### Scenario: Files arrive in any order

- **WHEN** another machine's files arrive in any order, cut, or a later version before the one it replaced
- **THEN** once all of them are there the index holds the same records and texts as one rebuilt from the whole store

#### Scenario: The later version goes away

- **WHEN** the file that holds the later version is gone
- **THEN** the text it had replaced is found again

#### Scenario: A line is damaged

- **WHEN** a line among the records is damaged
- **THEN** a search on this machine finds what the readers show from the other lines, and a later search does not read the store again for it

#### Scenario: A record its readers reject

- **WHEN** a malformed record of a topic, a page, a rule or a pin follows a valid one
- **THEN** the text of the valid one is still found

#### Scenario: The status of a rule changes

- **WHEN** only the status, a date or a count of a rule changes
- **THEN** its words are found and keep their stored embedding

### Requirement: An index of an earlier release is brought in line without a rebuild

The first search on such an index SHALL leave the replaced text out of the index, and SHALL keep the stored embeddings of every text that stays. The same SHALL hold after a process of an earlier release has read records into the index. A search that may not write to the index SHALL refuse a record of which nothing holds, and SHALL show one of which a part still holds.

#### Scenario: The first search after an update

- **WHEN** an index that holds every version is searched for a replaced word
- **THEN** nothing is found, and the pieces of the current texts keep their stored embeddings

#### Scenario: A server of an earlier release still runs

- **WHEN** it reads a new version of a rule or a page into the index before a process of this release does
- **THEN** the next search finds the current words and the fields that still hold, and not the replaced ones

### Requirement: History stays where it is read as history

No record SHALL be changed or removed from the store, and the events of the log SHALL stay findable.

#### Scenario: The store after a cleaned index

- **WHEN** the replaced text has left the index
- **THEN** the store holds every version of the page as before
