# Spec Delta

## ADDED Requirements

### Requirement: Only named forwarding paths remain

Every path below `src/` that the `doors` command of the relocation tool, run without `--by-load-points`, lists as a `shim`, a `forwarder` or a `mixed forwarder` SHALL have a row in `docs/modules/forwarding-paths.md` with its measured reasons and an end condition. The register test SHALL refuse a listed path without a row. The clean-up SHALL leave 17 such paths, each a `mixed forwarder`.

#### Scenario: A path that stays

- **WHEN** a statement kept with a reason still takes a forwarded name from `src/core/vault.ts`
- **THEN** the register has a row for the file with each reason, its count of importers, and what ends it

#### Scenario: A new forwarding file

- **WHEN** a change adds a file outside every declared module that only forwards a name from a declared door, and gives it no row
- **THEN** the register test fails and names the file

#### Scenario: A forward beside real code

- **WHEN** a file with statements of its own forwards a name from a declared door and has no row
- **THEN** the register test fails and names the file and the forwarded name

### Requirement: A module's own opener groups are no forwarding paths

A file of a declared module that hands names to that module's own opener groups SHALL NOT count as a forwarding path, which shows in that the same run gives it none of the kinds `shim`, `forwarder` and `mixed forwarder`.

#### Scenario: A forward for the module's own opener

- **WHEN** a file of a declared module hands on a name of another file of that module and has no row
- **THEN** the register test passes

### Requirement: A removal starts from an empty preview

Before a drained path is removed, the preview of the rewrite on the tree the removal starts from SHALL propose nothing for its scope list. A proposal means that merged work took an old path again, and the rewrite SHALL run once more in a commit of its own first.

#### Scenario: A branch took an old path

- **WHEN** a branch merged after the rewrite imports a drained forwarder
- **THEN** the preview names the statement, and the removal does not start

## MODIFIED Requirements

### Requirement: Removals land after every rewrite that drained them

A removal SHALL land in a later commit than every rewrite that drained the path or name. That commit SHALL take its removal set from the tree before any edit of its own and SHALL retarget no importer of a shim or forwarder.

#### Scenario: A path drained in the removal part

- **WHEN** the last importer of a path would be retargeted in the commit that removes paths
- **THEN** the path is missing from the removal set taken before that commit, and it stays
