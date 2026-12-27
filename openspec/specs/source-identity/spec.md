# source-identity Specification

## Purpose

How one document keeps one source page however its path is written, and how it is found again to be updated or forgotten.

## Requirements

### Requirement: One document has one source page

Every spelling of a path that names the same place in the vault by its `.` and `..` segments or by a link around it SHALL lead to the same source page and the same distillation, in a vault without an older page or with one written for that place or for `./` before it. An address outside the vault and a path that the product does not take for a place in the vault, as given or evened out, SHALL keep their identity as given. The verdict whether a source is trusted SHALL not change.

#### Scenario: Three spellings

- **WHEN** `Articles/a.md`, `./Articles/a.md` and `Articles/../Articles/a.md` are taken in one after the other, in any order
- **THEN** one source page exists, and the second and third call answer that no page was created

#### Scenario: A file at the top that is no note

- **WHEN** `notes.txt` and `Articles/../notes.txt` are taken in
- **THEN** each has its own page, as before

#### Scenario: Two addresses

- **WHEN** `https://example.org/a` and `https://example.org/a#part` are taken in
- **THEN** each has its own page, as before

### Requirement: A page of an older spelling is updated

An ingest or a distillation that finds no page under the identity SHALL look for one under the spelling as given and under the identity with `./` before it. A page found SHALL be rewritten in place with the identity as its source.

#### Scenario: The older page alone

- **WHEN** a page was written for `./Articles/a.md` by an earlier version and `Articles/a.md` is taken in
- **THEN** that page is updated and no other is created

#### Scenario: The older page may not be read

- **WHEN** the page found is one the caller may not read
- **THEN** the answer is the one a page under the identity gets in that case, no source page is written, the manifest is unchanged, and the answer does not say under which spelling the page lies

### Requirement: A write session adds no second source page

A write session SHALL refuse an artifact that calls itself a source page of a source that has a page other than the target, unless the target is itself a page of that source, before anything is committed, at a submit and again at an approval. The refusal SHALL name the page that exists. A page the caller may not read SHALL count as absent, except that one in the private partition of the store refuses the call with the fixed answer when the caller can read no other page of the source.

#### Scenario: A second page

- **WHEN** `Articles/a.md` has a source page and a session submits another page of that kind with `source_path: ./Articles/a.md`
- **THEN** it is refused with `source-has-page`, the page is named, and no page is written

#### Scenario: A page that cites the source

- **WHEN** a session submits a report that links the source
- **THEN** it is committed as before

#### Scenario: The page itself

- **WHEN** a session was opened to overwrite the source page and submits it
- **THEN** it is committed as before

#### Scenario: Two pages exist already

- **WHEN** two pages of one source exist and a session overwrites one of them
- **THEN** it is committed as before

#### Scenario: The page appears while the session waits

- **WHEN** a session waits for an approval and the source is taken in meanwhile
- **THEN** the approval is refused with the way on, and no page is written

#### Scenario: The page is private

- **WHEN** a caller below local reach submits a second page and the first one is marked private, on a machine that keeps its pages as files
- **THEN** the answer is the one it gets when there is no first page

#### Scenario: The page is in the private partition of the store

- **WHEN** a caller below local reach submits a second page and the store keeps the first one in its private partition
- **THEN** the call is refused with the fixed answer every writer gives for one, and no page is written

### Requirement: The record of a session does not name the page

The record of a session SHALL keep the refusal of a second source page without the name of the page that exists, because a later reader of the session may not be allowed to read that page.

#### Scenario: A refusal is read later

- **WHEN** a submit at local reach is refused because of a private page, and a caller below local reach then asks for the state of the session
- **THEN** it learns that the source has a page, and not which

### Requirement: A source is forgotten by any path that names it

Listing and forgetting the pages of a source SHALL find each page, link and manifest row whose path names the same file of the vault, whichever spelling the page or the caller uses. An address SHALL be compared as it is written. A path that ends at the vault itself SHALL name no source. What a caller may not read SHALL stay unnamed, and a page that cites another source as well SHALL be reported and kept, as before.

#### Scenario: An older spelling on the page

- **WHEN** an earlier version wrote pages for `./Articles/a.md` and `Articles/../Articles/a.md`, and the source is forgotten as `Articles/a.md`
- **THEN** both pages go, and the next batch plan offers the file

#### Scenario: An older spelling in the call

- **WHEN** the page states `Articles/a.md` and the source is forgotten as `./Articles/a.md`
- **THEN** the page goes, and the pages of other sources stay

#### Scenario: The page of another source links to it

- **WHEN** the text of the page of `Articles/b.md` links to `Articles/a.md`, and `Articles/a.md` is forgotten
- **THEN** the page of `Articles/b.md` stays and is reported

#### Scenario: A number sign in a path or an address

- **WHEN** a page cites `./Articles/C#.md` or `https://example.org/a#/b`
- **THEN** the first is found for `Articles/C#.md`, and forgetting `https://example.org/a` reports the second and does not remove it
