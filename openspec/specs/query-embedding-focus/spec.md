# query-embedding-focus Specification

## Purpose

Which part of a long query is embedded for the search by meaning, and how the shortening is reported.

## Requirements

### Requirement: A long query is embedded by its question

A query of 500 characters or more, or longer than the window of the embedding model, SHALL be embedded by its last question of at least two words. Without one it SHALL be embedded by its last sentence of at least two words, and otherwise by its last 500 characters. When the chosen part exceeds the window, its end SHALL be kept. The text search SHALL use the whole query. A passage the caller declared for the meaning search itself SHALL be shortened by the window only.

#### Scenario: Instructions before a question

- **WHEN** a query holds 1200 characters of instructions and ends with a question
- **THEN** the text that is embedded is the question

#### Scenario: No question

- **WHEN** a long query holds no question mark
- **THEN** the text that is embedded comes from its end, not from its beginning

#### Scenario: A question of one word

- **WHEN** a long query ends with a question and "Why?" after it
- **THEN** the question before "Why?" is embedded

#### Scenario: A question over two lines

- **WHEN** the question of a long query is wrapped, so its second line begins in lower case
- **THEN** both lines are embedded as one sentence

### Requirement: The shortening is reported

An answer whose query was shortened SHALL say so in a warning and in the trail code `semantic-query-shortened`, with the length before and after. A shorter query SHALL be embedded unchanged and SHALL give no such report.

#### Scenario: Just below the length

- **WHEN** a query has 499 characters and fits the model
- **THEN** it is embedded unchanged, and the answer is the one of before

#### Scenario: At the length

- **WHEN** a query has 500 characters and ends with a question
- **THEN** the answer reports 500 and the length of the question
