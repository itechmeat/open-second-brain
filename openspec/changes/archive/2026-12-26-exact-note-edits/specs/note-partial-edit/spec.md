# note-partial-edit Specification Delta

## Purpose

How one section or one passage of a note is edited without sending the whole page.

## ADDED Requirements

### Requirement: A section can be edited by its heading

An update SHALL be able to replace a section with its subsections, to insert text before or after it, and to add text at the top of the body. Every byte outside the edited place SHALL stay, except a blank line above and one below an inserted text where none stands, and the origin stamp that every write by a tool corrects. A missing page SHALL be refused and not created. A section SHALL be found by the rule `brain_read_note` finds it by.

#### Scenario: Replace one of two sections of the same name

- **WHEN** the section `Auth/Decisions` is replaced in a note that also holds `Search/Decisions`
- **THEN** only the first changes

#### Scenario: Replace a section by itself

- **WHEN** the text of a section is read and sent back as its replacement
- **THEN** the file is not written and the answer says so

#### Scenario: The heading is left out of the replacement

- **WHEN** the new text does not start with a heading of the same level
- **THEN** the edit is refused as `section_heading_missing` and the page stays

#### Scenario: The new text has no line end

- **WHEN** a section is replaced by a text without a line end at its end
- **THEN** the blank lines before the next heading stay, and the heading begins its own line

#### Scenario: The new text opens a code block

- **WHEN** the new text opens a code fence or a comment and does not close it
- **THEN** the edit is refused and the page stays

#### Scenario: An empty replacement

- **WHEN** a section is replaced by an empty text without `allow_empty`
- **THEN** the edit is refused and the page stays

#### Scenario: Insert after a section with subsections

- **WHEN** text is inserted after `Decisions`, which holds `Auth`
- **THEN** the text stands after the end of `Auth` and before the next heading of the level of `Decisions`

#### Scenario: A missing page

- **WHEN** any edit names a page that is not there
- **THEN** it is refused as `target_missing` and no page is made

#### Scenario: An edit and a whole body together

- **WHEN** an update holds both `edit` and `content`
- **THEN** it is refused and the page stays

### Requirement: A replacement states its count

A replacement of text SHALL name the exact text and the number of places. It SHALL count in the body only, from left to right and without overlap. When the body holds another number, the edit SHALL be refused as `count_mismatch` with the number found and without a change.

#### Scenario: The count fits

- **WHEN** a text stands twice in the body and the expected count is two
- **THEN** both places are replaced

#### Scenario: The count does not fit

- **WHEN** the same text stands three times
- **THEN** the edit is refused, names three, and the page stays

### Requirement: An edit does not touch or reveal a private part

An edit from another machine on a page whose text that caller is not shown in full, be it a private region or a credential, SHALL be refused before a heading is looked up or a place is counted. The refusal SHALL be the same whatever the edit names.

#### Scenario: Trying out a hidden word

- **WHEN** a caller on another machine replaces a word that stands only in the private region, and then a word that stands nowhere
- **THEN** both answers are equal

#### Scenario: Trying out a hidden credential

- **WHEN** a caller on another machine replaces the beginning of a password that the read hides, and then another text
- **THEN** both answers are equal

#### Scenario: Trying out a hidden heading

- **WHEN** a caller on another machine replaces a section whose heading stands only in the private region, and then one that stands nowhere
- **THEN** both answers are equal
