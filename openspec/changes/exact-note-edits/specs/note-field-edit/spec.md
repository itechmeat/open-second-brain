# note-field-edit Specification Delta

## Purpose

How a single field in the head of a note is changed or removed.

## ADDED Requirements

### Requirement: A field can be removed

An update that sends `null` for a front matter field SHALL remove that field and leave every other line as it is. A field that is not there SHALL change nothing. A field that holds nested values, a block text or a comment SHALL be refused before the file is written. Fields that decide who may read or write the page SHALL NOT be removable. A creation SHALL refuse `null`.

#### Scenario: Remove one field

- **WHEN** a page holds `status`, a comment line and `tags`, and `status` is removed
- **THEN** the comment line and `tags` stand as before

#### Scenario: Remove the last field

- **WHEN** the only field of a page is removed whose text starts with `---`
- **THEN** an empty block stays, and the page can be edited again

#### Scenario: Remove the owner

- **WHEN** an update sends `null` for `owner`, `Visibility` or `access`
- **THEN** it is refused as `reserved_frontmatter_key` and the page stays

#### Scenario: Remove a field with a comment

- **WHEN** the line of the field ends in a comment
- **THEN** the update is refused as `target_frontmatter_lossy` and the page stays

### Requirement: A value keeps its type

A text SHALL be written so that a YAML 1.2 reader reads the same text, also when it looks like a number, a truth value or null, alone and in a list. A number and a truth value SHALL be written as such. A text that looks like a date SHALL be written without quotes. This holds for the note tools; the pages the product writes for itself keep their form.

#### Scenario: Text and number

- **WHEN** `code` is set to the text `42`, and in another page to the number `42`
- **THEN** the pages hold `code: "42"` and `code: 42`

#### Scenario: Only the type changes

- **WHEN** a page holds `code: 42` and `code` is set to the text `42`
- **THEN** the page holds `code: "42"`

#### Scenario: The same value again

- **WHEN** a page holds `code: "42"` and `code` is set to the text `42`
- **THEN** the file is not written
