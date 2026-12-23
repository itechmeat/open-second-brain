# Spec Delta

## ADDED Requirements

### Requirement: The topics handle serves the human view

The handle `openTopics()` returns SHALL have the groups `fold`, `pages`, `show` and `viewWriter`: the records folded into topics, what the pages of a topic show and are named, one topic as stored, and the holder of the view writer role with its records. The view and the callers that start it SHALL reach the topics through them alone, and each group SHALL load only the files pinned for it.

#### Scenario: A group is loaded

- **WHEN** one of the four groups resolves
- **THEN** its members are the names pinned for its files, each identical to the export of its file

#### Scenario: The writer role alone

- **WHEN** store creation opens the group `viewWriter` in a fresh process
- **THEN** no file of the group `pages` is loaded by it

#### Scenario: The copied folder name

- **WHEN** the test compares the names the topics hold of the view with those of the `core/paths` door
- **THEN** they are equal
