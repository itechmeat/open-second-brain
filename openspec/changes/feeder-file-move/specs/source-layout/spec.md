# Spec Delta

## ADDED Requirements

### Requirement: A place beside a declared module is final

Each of the 86 files that no door can take without a load point gaining a file SHALL lie in a unit beside its module, which the catalogue names as feeding that row. That place SHALL be the final one: a later plan SHALL NOT move the file into the module, and the page of module graduation SHALL say that the row stays at the level declared.

#### Scenario: The file writers

- **WHEN** a contributor asks why `fs-atomic.ts` lies in `src/core/files` and not behind the door of `core/fs`
- **THEN** the page says that load points would gain files, and that the place is final

#### Scenario: A module that claims graduation

- **WHEN** a row has a unit beside its root with files
- **THEN** the report states the level declared and counts those files as outside the root

### Requirement: Only three files stay in the flat roots

After the second move, the flat roots SHALL hold only `src/core/brain/intent-review.ts`, `src/core/brain/manifest.ts` and `src/core/brain/sdk.ts`, and a shim that waits for an open pull request. Each of the three SHALL stay until the door of its row can serve its importers.

#### Scenario: An old path

- **WHEN** a contributor looks up `src/core/config.ts`
- **THEN** it does not exist, and the kept move list gives `src/core/config/config.ts`

#### Scenario: The baseline

- **WHEN** the entries of rule L4 are counted
- **THEN** there is one for each file that stays, and none for a file that moved
