# Spec Delta

## MODIFIED Requirements

### Requirement: Rules and claims operations arrive through the notes ports

A file of the module SHALL read an operation of `core/rules` or `core/claims` only as a member of the value its caller passes, typed by a port that names the members the function reads, and SHALL import no inner file of `core/rules`, `core/claims`, `core/brain/policy` or `core/brain/secrets`.

#### Scenario: The recorded edges of the module

- **WHEN** `boundaries/baseline/core/brain/notes.jsonl` is read
- **THEN** it holds no D1 entry whose file lies in the module

#### Scenario: A new inner import

- **WHEN** a file of the module imports `src/core/rules/signal.ts`, `src/core/claims/schema-pack.ts`, `src/core/brain/policy/load.ts` or `src/core/brain/secrets/store.ts`
- **THEN** `bun run boundaries:check` reports a D1 breach naming both files

### Requirement: The reach census follows the notes ports

The lane-private partition reach census SHALL resolve a member of `policy` that a port of `note-walk.ts` picks from a rules group or from a claims group to the function the opener of that door forwards, whether the member is called or passed on as a value. It SHALL refuse a picked member its opener does not forward, and a group or the module of either door named there in any other form than a `Pick` of literal names.

#### Scenario: The handlers of the real tree

- **WHEN** the census runs on the repository
- **THEN** every write keeps the handlers it had when the module imported the operations, and 256 rows have no handler ancestor

#### Scenario: The rule switched off

- **WHEN** the fixture case "a rules or claims operation named by the notes ports is the function its door forwards" runs without the rule
- **THEN** it fails, and it passes with the rule

## REMOVED Requirements

### Requirement: The schema pack edge of a write session is the one left

**Reason**: The claims door serves the schema pack without loading the rest of the module, and the submit of a write session takes the read from its caller.

**Migration**: The requirement "The submit of a write session takes the schema pack from its caller" of the capability `claims-light-door` states the new contract.
