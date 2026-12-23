# Spec Delta

## ADDED Requirements

### Requirement: Only named forwarding paths remain

After the clean-up, a file SHALL forward a name of another module, or a file of its own module past its door, only while the register holds a row for it with a measured reason and an end condition. The clean-up SHALL leave three such files: the configuration names of policy, the activity line of the briefs and the maintenance journal. A shim or forwarder that only an open pull request imports MAY stay as a fourth kind, with that reason.

#### Scenario: The configuration names of policy

- **WHEN** a command takes configuration names from `src/core/brain/policy/config-exports.ts`
- **THEN** the register names the file, the load points that would gain files through the policy door, and the change of that door that ends the row

#### Scenario: A new forwarding file

- **WHEN** a change adds a file that only forwards a name of another module and gives it no row
- **THEN** the register test fails and names the file

#### Scenario: A forward beside real code

- **WHEN** a file with statements of its own forwards a name from a declared door and has no row
- **THEN** the register test fails and names the file and the forwarded name

### Requirement: A removal starts from an empty preview

Before a drained path is removed, the preview of the rewrite on the merged base SHALL propose nothing for its scope list. A proposal means that merged work took an old path again, and the rewrite SHALL run once more in a pull request of its own first.

#### Scenario: A branch took an old path

- **WHEN** a branch merged after the rewrite imports a drained forwarder
- **THEN** the preview names the statement, and the removal does not start
