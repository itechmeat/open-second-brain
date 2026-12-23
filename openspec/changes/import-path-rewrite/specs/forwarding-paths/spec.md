# Spec Delta

## ADDED Requirements

### Requirement: The rewrite of import paths stands alone

The pull request that rewrites imports to a door or to the file that declares the name SHALL change import and export statements only, apart from its scope list, the `allow` and `exceptions` of declarations with their catalogue rows, and the boundary records. It SHALL move no file and no declaration of code, and delete no file. The committed command SHALL give the same tree on the merged base, and `verify-doors` SHALL report no finding.

#### Scenario: The rewrite is repeated

- **WHEN** the command runs on a clean checkout of the merged base
- **THEN** every file equals that of the pull request, byte for byte

#### Scenario: The two proofs

- **WHEN** the pull request is accepted
- **THEN** it states both: the repeated run, which shows that no edit by hand slipped in, and the comparison with the base, which shows that every name keeps its declaration
