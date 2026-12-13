# declared-modules Specification

## Purpose

The enforcement, by the boundaries gate of Open Second Brain, of the rules `docs/module-conventions.md` gives a declared module and a relocation shim: the declaration, the door, the layers, the forbidden external targets, the exact form of a shim, and the two moments at which import edges into a module or to a shim are recorded.

## Requirements

### Requirement: A declaration is read and held to its form

The gate SHALL read every `module.json` that lies in the root of a unit that is not a flat root, and SHALL fail with a finding of rule M1 that names the file when its text is no JSON object, holds an unknown field, lacks `layer`, `tier` or `allow`, holds a value outside those the conventions allow, or holds a list that is unsorted or repeats an entry. Such a finding SHALL never be recordable in the baseline.

#### Scenario: An unknown field

- **WHEN** a `module.json` holds a key the conventions do not name
- **THEN** the gate fails with a finding of rule M1 that names the file, and the update records nothing

#### Scenario: An unsorted list

- **WHEN** `allow` holds its names out of code unit order
- **THEN** the gate fails with a finding of rule M1

#### Scenario: One defect, one finding

- **WHEN** a `module.json` has a defect of form
- **THEN** no finding about its `allow` is added, and other modules still check M2 but skip Y1 for this target

### Requirement: A module is entered only through its door

The gate SHALL fail when a declared module has no `index.ts` in its root, and when a file of one declared module imports a file of another that is not its door. An import of an inner file from code outside every declared module, tests included, SHALL be a breach of rule D1 that only a baseline entry tolerates. The edge from a shim to its target SHALL be exempt.

#### Scenario: A declared module reaches past a door

- **WHEN** a file of a declared module imports an inner file of another declared module
- **THEN** the gate fails with a finding that cannot be recorded

#### Scenario: A new import from undeclared code

- **WHEN** a file of a unit that is not declared gains an import of an inner file of a module declared earlier
- **THEN** the gate fails with a new breach of rule D1, and the update adds no entry

#### Scenario: A test imports the door

- **WHEN** a test imports the `index.ts` of a module
- **THEN** no finding exists for that import

### Requirement: A door holds only named re-exports of its own module

The gate SHALL fail when a door holds anything but export declarations by explicit name that target files of the same module which are not shims: a local declaration, an import, `export *`, a default export, a name with an inline `type` modifier, or a re-export from another module or an external package. A door referencing itself SHALL fail D3 alone for that reference. An inner file importing its own door SHALL fail D4. An empty or comment-only door SHALL pass.

#### Scenario: A star in a door

- **WHEN** a door uses a star or namespace star export
- **THEN** the gate reports forbidden D2 without a duplicate new D2 record, even with a prior baseline entry

#### Scenario: A door with logic

- **WHEN** a door holds a constant or a function of its own
- **THEN** the gate fails with a finding of rule D3

#### Scenario: A door that forwards another module

- **WHEN** a door re-exports a name from a file outside its module
- **THEN** the gate fails with a finding of rule D3

#### Scenario: A file imports its own door

- **WHEN** an inner file of a module imports the `index.ts` of that module
- **THEN** the gate fails with a finding of rule D4

### Requirement: `allow` is exactly what the module imports

The gate SHALL exclude validated shim forwarding from both `allow` and `exceptions`, including the check for unused entries. For other edges the gate SHALL fail when a module imports, by any kind of edge, a declared module that its `allow` does not list, and when `allow` lists a module that no file of it imports. Every dynamic import of a module SHALL be resolved.

#### Scenario: A listed module that is not imported

- **WHEN** the last import of a listed module is removed and the list is not changed
- **THEN** the gate fails and names the module and the entry

#### Scenario: A type-only import

- **WHEN** a module imports only a type from the door of a module it does not list
- **THEN** the gate fails

#### Scenario: A computed dynamic import

- **WHEN** a file of a declared module calls `import()` with an argument that is no string literal
- **THEN** the gate fails with a finding of rule M2

### Requirement: Exceptions are exact and do not rot

Apart from validated shim forwarding, an import of a source file that lies in no declared module SHALL be accepted from a declared module only when its `exceptions` lists that exact file. The gate SHALL fail on an entry of `exceptions` that no file of the module imports, that names a file of a declared module, or that names no existing file.

#### Scenario: Forwarding into undeclared code

- **WHEN** a validated shim inside a declared module forwards to a file of an undeclared unit
- **THEN** the edge needs no exception and cannot justify keeping one

#### Scenario: An exception leaves directions intact

- **WHEN** a core module adds an excepted import of an undeclared entry unit
- **THEN** the gate fails with new Y2

#### Scenario: An exception that is no longer used

- **WHEN** the import an entry of `exceptions` covers is removed and the entry stays
- **THEN** the gate fails and names the entry

#### Scenario: The excepted file becomes part of a module

- **WHEN** the unit of a file named in `exceptions` is declared
- **THEN** the gate fails until the exception is removed and the import is dropped or rewritten to the door with an `allow` entry

### Requirement: Layers and acyclicity of `allow`

The gate SHALL fail when an entry of `allow` names a module with a valid declaration of a layer that the layer of the importing module may not import, and when the `allow` entries of the declared modules form a cycle.

#### Scenario: A kernel module lists a domain module

- **WHEN** a module of the kernel layer lists and imports a module of the domain layer
- **THEN** the gate fails with a finding of rule Y1

#### Scenario: Two modules list each other

- **WHEN** two modules of the same layer list and import each other
- **THEN** the gate fails with a finding of rule Y3 for each of them

### Requirement: Forbidden external targets are not reachable

For each declared `forbidExternal`, the gate SHALL follow only resolved run-time edges from every module file through any source file, including shims. It SHALL fail on run-time external matches by whole component, ignoring trailing slashes on relative directories, and on unresolved dynamic imports in reachable files. Each unresolved finding SHALL name the declaration and reachable file.

#### Scenario: An empty list and an unresolved import

- **WHEN** a module declaring `forbidExternal: []` reaches an undeclared file with an unresolved dynamic import
- **THEN** M3 fails for that declaration and file, while omitting the field skips M3

#### Scenario: Reached through another module

- **WHEN** a module forbids `node:child_process` and a file of a module it imports loads `child_process` by value
- **THEN** the gate fails and names the declaring module and the importing file

#### Scenario: Only a type is imported

- **WHEN** the only import of the forbidden target on the way is a whole statement `import type`
- **THEN** the gate passes

#### Scenario: A name that merely starts alike

- **WHEN** a module forbids `foo` and a reached file imports `foobar`
- **THEN** the gate passes

### Requirement: A shim has the exact form and only appears where a file was

Only a first-line `// relocation-shim:` marker SHALL trigger R2. The gate SHALL reject a candidate without a trimmed removal condition, with other comments, with a missing, external, self or shim target, or at a path without a base source file when comparing revisions. Only validated shims SHALL receive R2 exemptions. The gate SHALL require a value star and, exactly for a run-time default, one unaliased value re-export of `default` from the same specifier.

#### Scenario: A target has a value default

- **WHEN** the target has a default expression, value declaration or value export named `default`
- **THEN** omitting the value default re-export fails R2

#### Scenario: A type-only default

- **WHEN** a shim forwards a default interface with a second value export
- **THEN** the gate fails with forbidden R2

#### Scenario: A shim with an extra statement

- **WHEN** a file with the marker line holds a statement besides the two forwarding exports
- **THEN** the gate fails with a finding of rule R2, and the `export *` of the file counts as a breach of rule D2

#### Scenario: A shim at a new path

- **WHEN** a file with the marker line is added at a path that held no file in the base
- **THEN** the gate with the base fails with a finding of rule R2

#### Scenario: An export star without the marker

- **WHEN** a file holds `export *` and no marker line
- **THEN** it is no shim and the `export *` is a breach of rule D2

### Requirement: No new import of a shim

Every import edge that targets a valid shim SHALL be a breach of rule R4 that only a baseline entry tolerates.

#### Scenario: A new importer of a shim

- **WHEN** a file gains an import of the old path after the shim was created
- **THEN** the gate fails with a new breach of rule R4, and the update adds no entry

### Requirement: Edges into a module and to a shim are recorded once

The update SHALL record the D1 breaches of a module when it finds the module declared without its line in `boundaries/recorded.txt`, and the R4 breaches of a shim when it finds the shim without its line, and SHALL add the line. With a base that has the line, the gate SHALL fail on an entry without an identical base entry or eligible successor pairing. A line whose module or shim is gone SHALL be stale.

#### Scenario: A module is declared

- **WHEN** a unit that tests and undeclared code import inner files of gets a `module.json` and the update runs
- **THEN** each such edge has an entry, the entry of a test is filed under the unit of the module, and the gate passes

#### Scenario: A second recording

- **WHEN** a later change deletes the line of a module, adds an import past its door and runs the update
- **THEN** the gate with the base fails for the entry the base did not hold

#### Scenario: A second shim recording

- **WHEN** a change deletes an existing shim line, adds an importer and runs the update
- **THEN** the gate with the base reports grown R4

#### Scenario: A shim is removed

- **WHEN** a shim is deleted and its line stays
- **THEN** the gate fails with a stale finding until the update removes the line

### Requirement: Entries follow a relocation with a shim

With a base, entries SHALL follow a moved file to its validated shim's target except L4, which stays at the shim. A rewritten edge target SHALL also qualify at the shim destination or the existing or new door of the declared module holding the old target or shim destination. The gate and update SHALL match one-to-one only for continuing breaches of the same rule. Door rewrites apply only to targets.

#### Scenario: Rewriting to the door

- **WHEN** an undeclared importer rewrites a recorded Y2 edge from an inner file or shim to the corresponding door
- **THEN** the update with a base transfers Y2 once, removes obsolete D1 and R4 entries and grants no tolerance for an unrelated door

#### Scenario: A file moves and leaves a shim

- **WHEN** a file with a continuing L1 count is moved, a shim is left at its old path and the update runs with the base
- **THEN** the entry names the new path and the gate with the base passes

#### Scenario: An importer is rewritten

- **WHEN** an import that has a Y2 entry is rewritten from a shim to the shim's target and the update runs with the base
- **THEN** the entry names the new target and the gate with the base passes

### Requirement: A declaration agrees with its catalogue row

The gate SHALL fail when a declared module has no row of its name in `docs/module-catalogue.json`, or when the layer, the tier or the `allow` of the row differs from the declaration. For rules C2 and C3 a declared unit SHALL be host code exactly when its valid declared layer is host or composition. Under `src/core` the policy SHALL remove portable roots from catalogue host paths and add host and composition roots.

#### Scenario: A portable declaration with existing entries

- **WHEN** a unit with recorded C2, C3, L1 and inner D2 breaches becomes a portable module
- **THEN** the unchanged entries remain tolerated, and additional breaches fail even if another host row lists the unit

#### Scenario: A tier that differs

- **WHEN** a `module.json` states tier 1 and its row states tier 0
- **THEN** the gate fails and names the file and the field

#### Scenario: A portable module reads process state

- **WHEN** a unit declared with the domain layer gains a read of `process.env`
- **THEN** the gate fails with a new breach of rule C2

### Requirement: The real tree is not changed and the report counts modules

This change SHALL declare no module and leave no shim in the source tree, and the gate SHALL give the same verdict on the tree as before it. The report SHALL state the number of declared modules, of `exceptions` entries and of shims, under a higher schema number.

#### Scenario: The report of a tree without modules

- **WHEN** the report runs on a tree with no `module.json` and no shim
- **THEN** the three numbers of the `modules` key are zero
