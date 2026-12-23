# Spec Delta

## ADDED Requirements

### Requirement: A flat-root file moves when its place is final

A file SHALL leave a flat root only for a place under the root of its own row, or into the entry unit that alone ships its use, and SHALL move once. The first such move SHALL take the 40 files of its move list. A file that code outside a declared module imports SHALL stay until the door of that module can serve those imports.

#### Scenario: A file whose place is final

- **WHEN** a contributor looks up `src/core/brain/response-shape.ts` after the move
- **THEN** it lies at `src/core/answers/response-shape.ts`, and no file is left at the old path

#### Scenario: A file that has to wait

- **WHEN** a contributor asks why `src/core/config.ts` still lies in the flat root
- **THEN** the catalogue gives its owner, and the move list does not name it

#### Scenario: A file enters its door later

- **WHEN** a door can take a file that stayed
- **THEN** the file moves into that module, and this is its first move

### Requirement: The first flat-root move changes paths only

The 40 files SHALL move in one direct relocation whose plan the derivation prints, with no shim, no changed declaration of code and no deleted file. Every load point SHALL load the same set of files under the mapping. Every moved file SHALL keep the catalogue row it had on the base, no row SHALL be added, and no module SHALL join a cycle.

#### Scenario: The comparison of loads

- **WHEN** the loads of base and head are compared with the plan and the exact option
- **THEN** no point, file or set differs, and the command exits 0

#### Scenario: The page template

- **WHEN** the explorer page is written from an installed package after the move
- **THEN** it has the same bytes, and the lookup in `explorer.ts` is the only edit by hand in a moved file
