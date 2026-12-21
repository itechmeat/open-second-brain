# Spec Delta

## ADDED Requirements

### Requirement: The rules door does not export the session codec

The `core/rules` door SHALL NOT export `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress` or `expand`, and no group of the rules handle SHALL hold them. These names SHALL be declared by the `core/text` kernel door, and the rules files that compress and expand signal prose and read the codec version of the memory pages SHALL take them from that door. The bytes the rules module writes and reads SHALL NOT change.

#### Scenario: The rules inventory leaves the codec out

- **WHEN** the exports of `src/core/rules/index.ts` and the members of every group of the rules handle are compared with the inventory the rules door test pins
- **THEN** none of the five codec names is exported or a member of a group, and the door test checks that each of them is exported by the `core/text` door instead

#### Scenario: A rules file reaches the codec

- **WHEN** a file of `core/rules` needs `compress`, `expand` or `CODEC_VERSION`
- **THEN** it imports them from `src/core/text/index.ts`, and no file of the module holds or forwards the codec

#### Scenario: Signal and memory page bytes stay

- **WHEN** a signal is written and its memory page is read on the tree that moved the codec
- **THEN** the stored signal body and the page text equal those of the base
