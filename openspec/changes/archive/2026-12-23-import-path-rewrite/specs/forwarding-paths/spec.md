# Spec Delta

## ADDED Requirements

### Requirement: The rewrite of import paths stands alone

The commit that rewrites imports to a door or to the file that declares the name SHALL change import and export statements only, apart from its scope list, the `allow` and `exceptions` of declarations with their catalogue rows, and the boundary records. It SHALL move no file and no declaration of code, and delete no file. Other work of the same pull request SHALL lie in other commits.

#### Scenario: A removal in the same pull request

- **WHEN** a pull request holds the rewrite and the removal of the files it drained
- **THEN** the removal is a later commit, and the commit of the rewrite deletes nothing

### Requirement: The rewrite is proven against its parent

The committed command SHALL give the tree of the rewrite commit again on the parent of that commit, and `verify-doors` SHALL report no finding with that parent as its base. A squash merge keeps the result and not the commit, so the pull request SHALL state the results of both proofs.

#### Scenario: The rewrite is repeated

- **WHEN** the command runs on a clean checkout of the parent of the commit
- **THEN** every file equals that of the commit, byte for byte

#### Scenario: The comparison with the parent

- **WHEN** `verify-doors` runs with the parent of the commit as its base
- **THEN** it exits with 0, which shows that every name keeps its declaration and no load point gains a file

#### Scenario: After a squash merge

- **WHEN** the pull request was merged as one commit
- **THEN** the main branch holds only the result together with the other work, neither proof can be repeated against a parent there, and the pull request is the record of both
