# Spec Delta

## MODIFIED Requirements

### Requirement: The door is the only public entry

`src/core/decision-model/index.ts` SHALL export the value `openDecisionModel` and type names only, each forwarded from the file that declares it. The handle `openDecisionModel()` returns SHALL have the method `groups` and one method for each group pinned in the door test, among them `config` and `rerank`. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports, and each member SHALL be the identical binding its file declares. Every value the door exported before SHALL be a member of exactly one group beside `rerank`, the read group that repeats the members the rerank of a search reads. A group SHALL be loaded where an operation runs; the light door itself MAY be imported statically, and a value another module reads while its file loads SHALL NOT come from it. Loading the door SHALL load the door and `src/core/decision-model/open.ts` and no other source file. A file outside the module SHALL reach any other file of the module only through an edge recorded when the module was declared.

#### Scenario: The inventory is checked

- **WHEN** the exports of the door and the members of every group are compared with the pinned inventory
- **THEN** the only value is `openDecisionModel`, every former value is a member of exactly one group beside `rerank`, and every name and source binding matches

#### Scenario: The door is loaded

- **WHEN** the static value closure of the door is computed
- **THEN** it holds the door and the opener only

#### Scenario: An importer bypasses the door

- **WHEN** the command handler imports `runDecision` from `src/core/decision-model/run.ts` after the declaration
- **THEN** the gate fails under D1 for that importer and target
