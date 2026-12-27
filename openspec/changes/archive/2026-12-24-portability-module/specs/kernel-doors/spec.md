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

### Requirement: The text door holds the prompt injection detector

The `core/text` door SHALL export `maskPromptInjection`, `CONTEXT_GUARD_PLACEHOLDER` and the types `ContextGuardSource`, `ContextSafetyReason` and `ContextSafetyReasonCode` from the existing kernel file of the untrusted-source fence. The context guard of the policy module SHALL compose this detector, with its output and reasons unchanged.

#### Scenario: The detector names are in the text inventory

- **WHEN** the pinned inventory of the `core/text` door in the kernel door test is compared with the door
- **THEN** it holds `maskPromptInjection` and `CONTEXT_GUARD_PLACEHOLDER` as values and the three types as whole-statement types

#### Scenario: One detector for both readers

- **WHEN** a text with a prompt injection pattern passes through the context guard of the policy module and through the preview of a knowledge pack
- **THEN** both replace the whole text with `CONTEXT_GUARD_PLACEHOLDER` and give the reasons they gave before

### Requirement: The paths door holds the read side of the vault pointer

The `core/paths` door SHALL export `resolvePointerVault`, `resolveActiveProfileVault`, `readProfilesRegistry`, `profilesPath` and the type `ProfilesRegistry` from the existing kernel file of the vault pointer, with the refusals and answers they had in the portability module. `src/core/config.ts` and the writers of the registry SHALL take them from that door.

#### Scenario: The pointer names are in the paths inventory

- **WHEN** the pinned inventory of the `core/paths` door in the kernel door test is compared with the door
- **THEN** it holds the four functions as values and `ProfilesRegistry` as a whole-statement type

#### Scenario: The vault of a configuration

- **WHEN** the configuration resolves a vault through a project pointer or an active profile
- **THEN** the vault, the warnings and the refusals equal those of the base, and no file of `core/brain/portability` is loaded

### Requirement: The paths door holds the local origin and the shipped trial window

The `core/paths` door SHALL export `LOCAL_ORIGIN` and `UNCONFIRMED_WINDOW_DAYS_DEFAULT` from the existing kernel file of the policy vocabulary. The shipped defaults of the policy module SHALL read the window from there.

#### Scenario: The two names are in the paths inventory

- **WHEN** the pinned inventory of the `core/paths` door in the kernel door test is compared with the door
- **THEN** it holds `LOCAL_ORIGIN` and `UNCONFIRMED_WINDOW_DAYS_DEFAULT` as values

#### Scenario: One default window

- **WHEN** the shipped brain configuration is compared with `UNCONFIRMED_WINDOW_DAYS_DEFAULT`
- **THEN** its `unconfirmed_window_days` equals that value, 14
