# note-byte-preservation Specification Delta

## Purpose

What of a page's bytes an edit through the note tools leaves as it was.

## ADDED Requirements

### Requirement: An edit keeps the line ends of the page

When every line end of a page is CRLF, text added or replaced by an update, an append or an edit SHALL be written with CRLF, and a text to be found SHALL be matched that way. Lines the edit does not name SHALL stay byte for byte; only the stamp `origin_channel: cli` gets the channel of a writer that is not the command line. On a page with both kinds of line ends the text SHALL be written as it was sent.

#### Scenario: One changed line

- **WHEN** the fifth line of a CRLF page of nine lines is changed by a body that uses LF
- **THEN** only the fifth line differs, and all nine end in CRLF

#### Scenario: The same edit on an LF page

- **WHEN** the same body is written to the LF copy of the page
- **THEN** only the fifth line differs, and all nine end in LF

#### Scenario: An append

- **WHEN** a text with LF is appended to a CRLF page
- **THEN** the old bytes stand unchanged in front, and the new lines end in CRLF

### Requirement: A page without front matter stays without

An edit of the body SHALL NOT add a front matter block, unless the first lines of the page would otherwise be read as fields.

#### Scenario: An append to a plain page

- **WHEN** text is appended to a page that starts with a heading
- **THEN** the page still starts with that heading

#### Scenario: Text that looks like fields

- **WHEN** a new body starts with `---`, `visibility: private` and `---`
- **THEN** the page is written so that these lines are read as text, as before
