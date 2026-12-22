# Spec Delta

## ADDED Requirements

### Requirement: The text door holds the knowledge pack stamp read

The `core/text` door SHALL export `KNOWLEDGE_PACK_FIELD`, `parseKnowledgePackStamp` and the type `KnowledgePackStamp` from the existing kernel file of the session stamp, with the bodies, signatures and semantics they had in the rules module. No other module's door SHALL export them.

#### Scenario: The stamp names are in the text inventory

- **WHEN** the pinned inventory of the `core/text` door in the kernel door test is compared with the door
- **THEN** it holds `KNOWLEDGE_PACK_FIELD` and `parseKnowledgePackStamp` as values and `KnowledgePackStamp` as a whole-statement type

#### Scenario: The stamp read keeps its parse

- **WHEN** a frontmatter value `name@digest12` and a value of another shape are parsed through the text door
- **THEN** the first gives the name and the twelve-character digest and the second gives `null`, as the search filters and the preference reader read them before

### Requirement: The text door holds the session codec

The `core/text` door SHALL export `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress` and `expand` from the existing kernel file of the plain-text form, with the bodies, signatures and semantics they had in the rules module. No other module's door SHALL export them.

#### Scenario: The codec names are in the text inventory

- **WHEN** the pinned inventory of the `core/text` door in the kernel door test is compared with the door
- **THEN** it holds `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress` and `expand` as values

#### Scenario: The codec keeps its bytes

- **WHEN** the sample of the portability format test is compressed through the text door, and text with long whitespace runs, code spans and the codec's marker character is compressed and expanded again
- **THEN** the compressed sample equals its recorded codec form, and the expanded text equals the input
