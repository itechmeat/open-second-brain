# kernel-doors Specification Delta

## ADDED Requirements

### Requirement: The text door owns the wiki-link format vocabulary

The `core/text` door SHALL export the value `WIKI_LINK_FORMATS`, the frozen choices `preserve`, `full` and `short` in that order, the value `isWikiLinkFormat`, which accepts exactly those choices, and the type `WikiLinkFormat` by a whole `export type` statement, each as the original binding defined in `src/core/text/plain-text.ts`. No file of the link graph SHALL define or forward these names, and the configuration reader and the links command SHALL take them from the text door.

#### Scenario: The vocabulary through the text door

- **WHEN** a consumer imports `WIKI_LINK_FORMATS`, `isWikiLinkFormat` and the type `WikiLinkFormat` from `src/core/text/index.ts`
- **THEN** the choices are the frozen `preserve`, `full` and `short`, `isWikiLinkFormat` accepts each of them and refuses any other string, and the inventory pinned by `tests/contract/kernel-doors.test.ts` holds the three names

#### Scenario: The link graph does not own the vocabulary

- **WHEN** the module `src/core/brain/link-graph/format-wikilink.ts` is loaded
- **THEN** it exports neither `WIKI_LINK_FORMATS` nor `isWikiLinkFormat`, and a named import of either or of the type `WikiLinkFormat` fails to type-check

### Requirement: The paths door owns two facts shared across modules

The `core/paths` door SHALL export `MINED_KEY_MAX_LENGTH`, the length limit of a mined mention key, and `VAULT_ADAPTER_REQUIRED_CODE`, the code of the refusal of a machine with no vault, each as the original binding of a file of that module. The tool contract, the vault adapter and the session readers SHALL take them from the paths door or forward that binding.

#### Scenario: The two names through the paths door

- **WHEN** a consumer imports both names from `src/core/paths/index.ts`
- **THEN** they are the values the mining lane, the vault adapter and the tool contract use, and the inventory pinned by `tests/contract/kernel-doors.test.ts` holds them
