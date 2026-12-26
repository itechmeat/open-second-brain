# Spec Delta: misspelled-visibility-key

## Purpose

How a key that is nearly `visibility` is recognised, so that a page meant to be private is not left open by a slip of spelling.

## ADDED Requirements

### Requirement: A near miss of the visibility key is refused by name

A write by a tool SHALL be refused when a frontmatter key the caller gives is one edit away from `visibility`, or two edits away and begins with `vis`, `viz` or `vsi`. An edit SHALL be one letter added, left out or replaced, or two neighbours swapped, and the case of letters SHALL NOT count. The refusal SHALL name the key and the one it misses. Nothing SHALL be stored, staged or logged as a write.

#### Scenario: A new note

- **WHEN** a note is created with `visiblity: private`
- **THEN** it is refused, the message names `visiblity` and `visibility`, and no file is written

#### Scenario: Two slips

- **WHEN** a note is created with `visablity: private` or `vizability: private`
- **THEN** it is refused in the same way

#### Scenario: A write session

- **WHEN** an artifact of a write session holds the misspelled key
- **THEN** the session answers with that error and takes a corrected artifact

#### Scenario: A batch

- **WHEN** one of the writes of a batch creates a note with the misspelled key
- **THEN** the batch is refused as a whole and no page is written

#### Scenario: An update

- **WHEN** an update sets a misspelled key
- **THEN** it is refused, and an update of a page that already holds one and sets other keys is accepted

### Requirement: A page head inside the body is asked too

The fields of a page head at the beginning of the body SHALL be asked like those of the note, in a head of YAML or TOML and with a quoted key. In a head of TOML that holds for one without tables and with white space around the `=`.

#### Scenario: A head inside the body

- **WHEN** the body of a new note begins with a page head that holds `visiblity: private`
- **THEN** it is refused

#### Scenario: An addition to a note without text

- **WHEN** a text that begins with such a head is appended to a note that has no text
- **THEN** it is refused, and behind other text it is accepted

### Requirement: A near miss of an informal key counts only when it closes a page

A key one edit away from `access`, `confidentiality` or `sensitivity` SHALL be refused only when its value is one that closes a page.

#### Scenario: A closing value

- **WHEN** a note is created with `sensitvity: confidential`
- **THEN** it is refused and the message names `sensitivity`

#### Scenario: A word that is no claim

- **WHEN** a note is created with `acces: by bus`
- **THEN** it is accepted

### Requirement: Other keys are never refused by this rule

A key outside those distances, and an exact key in any case of its letters, SHALL be judged as before.

#### Scenario: Ordinary words

- **WHEN** a note has the keys `visible`, `viability`, `disability`, `invisibility` and `usability`
- **THEN** it is accepted

#### Scenario: The exact key

- **WHEN** a note is created with `visibility: private` or `Visibility: private`
- **THEN** it is stored and closed as before

### Requirement: The page lint names pages that exist

The page lint SHALL report a page whose frontmatter holds a misspelled key, and SHALL change nothing.

#### Scenario: A page from before

- **WHEN** a page written by hand holds `visiblity: private` and the lint runs
- **THEN** the page and the key are named
