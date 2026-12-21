# Spec Delta

## MODIFIED Requirements

### Requirement: The door is the only public entry

`src/core/rules/index.ts` SHALL hold only the opener `openRules` and whole type re-exports, the inventory the requirement "The door holds the opener and the types" of the capability `rules-light-door` states; every value the door exported on the merged base SHALL be a member of exactly one group of the rules handle. A file outside the module SHALL reach any other module file only through an edge recorded at the declaration. Each exception of another declared module that names a module file SHALL be resolved at the declaration by an import of the door, any file it adds at an existing load point being an accepted load the design lists.

#### Scenario: The inventory is checked

- **WHEN** the value and type exports of the door and the members of the groups are compared with the pinned inventory
- **THEN** the only value is `openRules`, every type name and every group member matches its source binding, and names that only tests use are neither exported nor members

#### Scenario: An importer bypasses the door

- **WHEN** a command handler imports `mergePreferences` from `src/core/rules/merge.ts` after the declaration
- **THEN** the gate fails under D1 for that importer and target

#### Scenario: A declared module named a rule file by exception

- **WHEN** the sessions module lists `brain/signal.ts` among its exceptions and the rule lifecycle is declared
- **THEN** its importing files use the door by type import or by a dynamic import that opens the groups they read at the point of use, its `allow` lists `core/rules`, the exception is gone, and the comparison of load points reports no finding

#### Scenario: A sessions file loads the door at a hook

- **WHEN** a sessions file that a top-level hook reaches imports the door statically and the design lists no accepted load for that hook
- **THEN** the comparison of load points reports the files of the module the hook gains and fails
