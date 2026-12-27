# distillation-coverage Specification

## Purpose

What a distillation reports about the parts of its source it cites, and what is said where nothing could be counted.

## Requirements

### Requirement: A distillation reports what it cites

The answer of a distillation of a source with marked blocks SHALL hold the number of blocks, the number cited, the share in whole percent rounded down, the ids that are not cited in the order of the source, and the cited ids that do not exist. An unknown id SHALL not add to the share. The list of uncited ids SHALL hold at most 50, beside their full number.

#### Scenario: Four of ten

- **WHEN** a source has ten marked blocks and the claims cite four of them, one twice, and one block that does not exist
- **THEN** the answer says 40 percent, lists the other six, and names the unknown one

#### Scenario: A fifth

- **WHEN** a claim on a fifth block is added
- **THEN** the answer says 50 percent and lists five

### Requirement: No blocks is not zero

A source without marked blocks, one whose bytes the caller did not get, and an excerpt SHALL have no coverage in the answer.

#### Scenario: A source without marks

- **WHEN** a source without marked blocks is distilled
- **THEN** the answer is the one of before

### Requirement: A distillation answers from the text its caller is shown

The coverage and the quote check SHALL read the source as its caller is shown it. A block and a sentence that stand in a part marked private SHALL be answered to a caller below local reach as ones that do not exist.

#### Scenario: A private block

- **WHEN** a caller below local reach distills a source that has a marked block inside a private part, and quotes a sentence of that part
- **THEN** the block is counted and named nowhere, and the sentence is reported as not found

#### Scenario: The same at home

- **WHEN** a local caller does the same
- **THEN** the block is counted and the sentence is found, as before
