# note-page-lock Specification Delta

## Purpose

How a page marked as locked is kept from every change by the product.

## ADDED Requirements

### Requirement: The product does not change a locked page

When the stored front matter of a note holds `locked: true`, every tool, command and background pass SHALL leave the bytes and the path of the page as they are and SHALL name the refusal `PAGE_LOCKED`. The mark SHALL be read from the file and never from what the caller sends. Pages of the product under `Brain/` and pages of the human view SHALL NOT be covered.

#### Scenario: Removing the mark by a tool

- **WHEN** an update sends `locked: false`, `null` for `locked`, or a body
- **THEN** it is refused and the page stays locked

#### Scenario: The owner unlocks the page

- **WHEN** the owner removes the line in an editor and the update is sent again
- **THEN** it is applied

#### Scenario: A page that says false

- **WHEN** a page holds `locked: false`, or a nested field of that name
- **THEN** it is edited as any other page

#### Scenario: The owner locks the page while a write runs

- **WHEN** the owner sets the mark after an update has read the page and before it replaces it
- **THEN** the page stays, and the refusal is `PAGE_LOCKED` when the update names a checksum and `target_changed` when it names none

#### Scenario: A page the caller may not see

- **WHEN** a caller on another machine updates a locked page it may not read
- **THEN** the answer is the one for a missing page

#### Scenario: A page below a folder named Brain that is no brain

- **WHEN** a note lies in a folder named `Brain` that holds no `_brain.yaml`, and it is locked
- **THEN** the product leaves it as it is

### Requirement: A batch with a locked page writes nothing

A batch of note writes that names a locked page SHALL be refused before any page is written, with the index of that operation.

#### Scenario: The second of two pages is locked

- **WHEN** a batch updates an open page and then a locked one
- **THEN** it is refused as `PAGE_LOCKED` with the index of the second operation, and both pages stay

### Requirement: A folder with a locked page stays

A rename or move of a folder that holds a locked page SHALL be refused before any file is touched. The refusal SHALL name only pages the caller may read.

#### Scenario: One locked page among five

- **WHEN** a folder with five notes is renamed or moved and one of them is locked
- **THEN** all five notes stay, and the refusal names the locked one

### Requirement: Work on other pages goes on

A rename of another note SHALL be carried out when a locked page links to it; the link SHALL stay and the page SHALL be named in the answer. A pass over many pages SHALL skip a locked page, name it and go on.

#### Scenario: A locked page links to a renamed note

- **WHEN** a note is renamed that a locked page and an open page link to
- **THEN** the open page is updated, the locked page stays, and the answer names it

### Requirement: The mark only takes rights away

A write SHALL be refused when the permissions document or the mark refuses it. Setting the mark through a note tool SHALL be refused.

#### Scenario: The document allows the path

- **WHEN** the permissions document allows writes to a folder and a page in it is locked
- **THEN** a write to that page is refused

#### Scenario: A tool sets the mark

- **WHEN** a creation or an update sends `locked`
- **THEN** it is refused as `reserved_frontmatter_key` and nothing is written, the other operations of a batch included

### Requirement: The mark belongs to the vault of its owner

An export SHALL write a copy of a locked page without locking the copy, and an import SHALL NOT lock a page by what a bundle or a pack says. A trusted import of a bundle this product exported SHALL set the mark back. An export that would replace a locked page SHALL be refused before any file is written.

#### Scenario: A bundle is written again

- **WHEN** a vault with a locked page is exported twice into one folder
- **THEN** the second export replaces the whole bundle

#### Scenario: A bundle of someone else holds the mark

- **WHEN** a bundle or a pack with a page that says `locked: true` is imported
- **THEN** the imported page can be changed as any other

#### Scenario: The owner restores a bundle

- **WHEN** the owner imports the bundle of their own vault as trusted
- **THEN** the page is locked again

### Requirement: A page that cannot be read stays

A write to a page that is there and cannot be read SHALL be refused, since it cannot be known whether its owner locked it. Only a confirmed delete of that note SHALL remove it.

#### Scenario: No permission to read

- **WHEN** a pass writes to a note whose permissions refuse reading
- **THEN** the note stays as it is and the refusal names it
