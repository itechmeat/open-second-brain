# Spec Delta

## MODIFIED Requirements

### Requirement: Existing breaches are recorded and only shrink

The document SHALL define, in one place, a baseline: a list kept in the repository of tolerated breaches of statically checked rules. It SHALL state the only moments at which entries are recorded, that an entry is otherwise only ever removed and that its recorded number only ever shrinks, and that a breach without an entry, or beyond the number a non-import entry records, is forbidden. The rules about doors, declarations, shims and new code SHALL refer to it.

#### Scenario: Declaring a module that others reach into

- **WHEN** a module is declared while code outside declared modules still imports its inner files
- **THEN** those existing imports are recorded and keep working, and a new import of an inner file is forbidden

#### Scenario: A recorded breach is fixed

- **WHEN** a recorded import is removed
- **THEN** its entry is removed and cannot come back

## ADDED Requirements

### Requirement: What identifies a recorded breach

The document SHALL state that a baseline entry is identified by rule and file, for an import by importing file and resolved target, and for any other rule by the number of breaches the file holds.

#### Scenario: Two imports of one file

- **WHEN** a file with a recorded import of one inner file starts to import a second one
- **THEN** the document says that the second import has no entry and is forbidden

### Requirement: Three forms of a recorded exception

The document SHALL name the lists of the callers as the third form of a recorded exception, beside the baseline and the `exceptions` of a declaration, with the first recording of a scope as their only moment.

#### Scenario: Counting the forms of exception

- **WHEN** a reader looks up which exceptions to a Static rule exist
- **THEN** the document names three forms and no sentence in it says there are two

### Requirement: Callers and their lists

The document SHALL hold rule D7: what an entry unit, a hook or a plugin takes from `src/core` comes from the door of a declared module, by an edge recorded in the baseline, or from a file that the list of its caller holds, where a name counts for the file that declares it. It SHALL state which part of `src/core` the rule judges so far.

#### Scenario: Writing a new command

- **WHEN** a contributor writes a command that needs product code
- **THEN** the document says to use the door of the owner, which existing files may still be used, and that a list is not edited by hand
