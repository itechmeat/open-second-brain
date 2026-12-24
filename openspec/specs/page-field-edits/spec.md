# page-field-edits Specification

## Purpose

State that a change of named fields or of the text of a page keeps every other byte, and that a change that would lose something is refused.

## Requirements

### Requirement: A field change keeps the rest of the page

A writer that changes named frontmatter fields or the text of an existing page SHALL keep every other byte of the page, including comments, nested values, block text, line ends and a byte-order mark. The restamp of a privacy marker is not such a writer: it prints the page and refuses one it cannot print back.

#### Scenario: Heal links a mention

- **WHEN** the heal step adds a title or a link to a page whose frontmatter holds a comment, a nested map and block text
- **THEN** only the title line and the linked words differ

#### Scenario: Graph import merges into a page

- **WHEN** a graph is imported in merge mode over an existing page
- **THEN** the page gains the missing links and keeps its text and fields

### Requirement: A change that would lose something is refused

The system SHALL leave a page as it was and give a reason without an absolute path when the changed field holds a comment, a nested value or block text, when the page cannot be read or is not UTF-8, when its frontmatter block is not closed, or when the page changed since it was read. A graph import SHALL list such a page as rejected and need not give the reason.

#### Scenario: Page that is not UTF-8

- **WHEN** a label is assigned to a page that is not valid UTF-8
- **THEN** the call fails with the reason and the bytes stay

#### Scenario: Heal meets a page it cannot change

- **WHEN** the heal step cannot change one page safely
- **THEN** it names the page and the reason, and goes on with the others

#### Scenario: Graph import meets a page it cannot change

- **WHEN** a graph import in merge mode cannot change one page safely
- **THEN** it lists the page as rejected, and goes on with the others
