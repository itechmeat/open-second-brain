# Spec Delta

## MODIFIED Requirements

### Requirement: The graduation template is a tracked page

A page `docs/module-graduation.md` SHALL hold two templates, each with its admission conditions and numbered steps in order: the mechanical wave of eight steps, from inventory to the published path map, and the substantive batch of ten steps, from measurement to records. Each step SHALL state the decision it prescribes. The page SHALL name no person, role or tool that runs the work, and SHALL cite the module conventions by rule id.

#### Scenario: Choosing the root of a module

- **WHEN** a design decides where the files of a catalogue row will lie
- **THEN** the page gives one answer: the unit the row names when it exists, otherwise the existing unit that holds more than half of the files the catalogue plans for the row, with the row renamed to it, otherwise a new root named by the row

#### Scenario: When the files are claimed

- **WHEN** a design orders the claims of a module's files and its declaration
- **THEN** the page requires the claims first, by direct relocation in the mechanical wave, and the declaration afterwards in a substantive batch that moves no file

#### Scenario: A part below the usual size

- **WHEN** a design cuts its work into pull requests, whatever the number of changed files of each
- **THEN** the page gives no size and asks for no explanation of one: a mechanical change is one pull request of any size, and substantive work is one pull request per group that holds one dependency transition or one protocol boundary with its own acceptance, or several that share one admission and each keep their own acceptance

#### Scenario: The order of the steps

- **WHEN** a reader lists the steps of each template
- **THEN** the mechanical wave reads inventory, reservation, base, prerequisite cuts, direct relocation, records, proof, path map, and the substantive batch reads measure, level, dependencies, context and state, doors, declarations, importers, contract and tests, tier 2 evidence, records

#### Scenario: Two changes answer the same question

- **WHEN** two substantive designs each decide how an owned command loads the door
- **THEN** the page gives both the same answer: a literal dynamic import of the door inside the command's handler, with the load of that route measured and stated

#### Scenario: An importer that only partly qualifies

- **WHEN** an outside importer has several imports of the module's files and only some of them could take the door
- **THEN** the page requires the importer to move to the door as a whole file or to keep one disposition for all of them

#### Scenario: Where a violation is made

- **WHEN** an acceptance control runs the equivalence check, a command with a base revision or a comparison with a saved tree
- **THEN** the page requires a detached worktree under a temporary directory for it, and a copy of the files without history for every other violation

#### Scenario: A batch that declares several modules

- **WHEN** one substantive pull request declares more than one module
- **THEN** the page requires the declarations in catalogue order and the comparison run with the number of new declarations

## ADDED Requirements

### Requirement: A relocation is compared by exact mapped equality

The comparison of load points SHALL accept an option that, together with a move plan, reports as a finding every file added or removed at a load point, every added or removed load point, a given accept file and any change of the declared count, the proposals or the members of module cycles.

#### Scenario: A relocation that changes nothing

- **WHEN** a tree differs from the saved one only by the moves of the plan and the rewritten specifiers
- **THEN** the exact comparison exits 0

#### Scenario: A load point gains a door of a declared module

- **WHEN** a relocation adds a door of a declared module to an existing load point, which the ordinary comparison admits
- **THEN** the exact comparison reports the added file and exits 1

#### Scenario: A new cycle member with the same number of cycles

- **WHEN** a planned module joins an existing module cycle and the number of cycles does not change
- **THEN** the exact comparison names the new member and exits 1

### Requirement: The gate follows a move plan

The boundaries update and check SHALL accept a move plan and, with it, let a recorded entry be inherited only by the entry whose file and target are the mapped ones. The update, the check and the comparison SHALL each read a direct plan as well as a shim plan.

#### Scenario: An unmapped successor

- **WHEN** a tree lacks a file with a recorded breach, holds a new breach of the same rule at a path the plan does not map it to, and the check runs with the plan
- **THEN** the check reports the new breach, although the check without the plan pairs the two paths

#### Scenario: A direct plan given to the comparison

- **WHEN** the comparison of load points is given a direct plan
- **THEN** it reads the plan and follows its moves, where it refused every plan without a shim condition before

#### Scenario: A mapped successor

- **WHEN** a file with a recorded breach lies at the path the plan maps it to
- **THEN** the update re-keys the entry to that path and a second update changes nothing
