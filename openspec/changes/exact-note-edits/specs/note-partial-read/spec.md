# note-partial-read Specification Delta

## Purpose

How a range of lines or one section of a note is read, and where a read is refused.

## ADDED Requirements

### Requirement: A range of lines can be read by path or pointer

`brain_read_note` SHALL return the asked lines of a note as they stand in the file, each with its line number, together with the number of lines before, after and in total. A pointer `path:Lstart-Lend` SHALL give the same answer as the path with that start and count. The read SHALL need no index and SHALL write nothing.

#### Scenario: Forty lines from line 120

- **WHEN** a note of 300 lines is read with start 120 and count 40
- **THEN** the lines 120 to 159 are returned with their numbers, 119 lines are stated before and 141 after

#### Scenario: One line further

- **WHEN** the same note is read with start 121 and count 40
- **THEN** the lines 121 to 160 are returned

#### Scenario: The pointer of a hit

- **WHEN** the note is read with the pointer `path:L120-L159`
- **THEN** the answer equals the one for start 120 and count 40

#### Scenario: Past the end

- **WHEN** the start lies after the last line
- **THEN** the read is refused and names the number of lines

#### Scenario: A long answer

- **WHEN** the asked lines are longer than the limit of one answer
- **THEN** the answer ends between two lines and names the next line to read, and it holds at least one line

#### Scenario: A pointer and a line range together

- **WHEN** a call names a pointer and a start, or a section and a start
- **THEN** it is refused and names the arguments that exclude each other

### Requirement: One section can be read by its heading

`brain_read_note` SHALL return the section of a heading with its subsections, read from the file at the time of the call. A heading SHALL be named by its text or by the end of its heading path, joined with ` > ` or `/`. A line inside a code fence or a comment SHALL be no heading.

#### Scenario: A section with a subsection

- **WHEN** a note holds `## Decisions`, `### Auth` and `## Log`, and `Decisions` is read
- **THEN** the lines from `## Decisions` to the line before `## Log` are returned

#### Scenario: The subsection alone

- **WHEN** `Auth` of the same note is read
- **THEN** the lines from `### Auth` to the line before `## Log` are returned

#### Scenario: The heading is not there

- **WHEN** a section is asked for that the note does not have
- **THEN** the read is refused as `section_not_found` and returns no part of the note

#### Scenario: The heading is there twice

- **WHEN** `Decisions` stands under `Auth` and under `Search`
- **THEN** `Decisions` is refused as `section_ambiguous` with the path and line of both, and `Auth/Decisions` returns the first

#### Scenario: A heading inside a code block

- **WHEN** a code block, opened by an indented or by a longer fence too, holds a line that looks like a heading
- **THEN** the section around it does not end there, and the line cannot be asked for as a section

### Requirement: A read is refused where a note tool may not go

A path outside the vault, an excluded path, a folder that holds keys, the folder of the human view and a path that is no Markdown note SHALL be refused as a note write refuses them. A page below `Brain/` can be read. The write binding SHALL NOT limit a read.

#### Scenario: An excluded path

- **WHEN** a note is read that the vault scope excludes, by path, pointer or section
- **THEN** the read is refused with the code a note write gives, and no text is returned

#### Scenario: A path outside the write binding

- **WHEN** a note is read that lies in the vault and outside the declared write binding
- **THEN** its lines are returned

### Requirement: A read shows no more than the caller may see

A page the caller may not read SHALL be answered exactly as a missing one. For a caller on another machine the text of private regions, credentials and the fields that tell the state of a checkout SHALL be left out, line numbers SHALL stay, and headings inside private regions SHALL count as absent.

#### Scenario: A private region above the asked lines

- **WHEN** a caller on another machine reads lines below a private region of five lines
- **THEN** the lines carry the same numbers as for a caller on this machine

#### Scenario: A private heading

- **WHEN** a caller on another machine asks for a heading inside a private region
- **THEN** the answer is the same as for a heading that does not exist

#### Scenario: A page that is withheld

- **WHEN** a caller on another machine reads a private page, by path, pointer or section
- **THEN** the answer is the one for a page that does not exist, and no count and no checksum is given

#### Scenario: A credential of several lines

- **WHEN** a caller on another machine reads a page that holds a key of several lines
- **THEN** no line of the key is returned, and the lines below it keep their numbers
