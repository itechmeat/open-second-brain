# relocation-tool Specification Delta

## MODIFIED Requirements

### Requirement: The second step rewrites every importer

For each statement importing a moved shim in any of the five forms, `rewrite` SHALL target the new file when the new path lies in no declared module or the importer lies in that module. Any other importer, under `src/` or not, SHALL target the door in every statement naming a moved file of the module when those statements use only static named bindings that the door forwards unchanged, with value exports for values; otherwise it SHALL stay unchanged and be listed as `kept on shim`. Skip shims.

#### Scenario: Verification after a rewrite

- **WHEN** an edge to this plan's shim remains from an importer that the report does not list as kept on the shim
- **THEN** verification after actual writes fails with exit 1, while a dry run skips that post-write check

#### Scenario: One importer needs two targets

- **WHEN** a source outside the destination module imports a forwarded value by name and separately imports a default with named bindings from the same shim
- **THEN** neither statement changes and the report lists the importer as kept on the shim

#### Scenario: A type export cannot forward a value

- **WHEN** an outside source imports a name as a value and separately as a type and the door only forwards that type
- **THEN** neither import changes and the importer is kept on the shim

#### Scenario: Internal and test importers

- **WHEN** a source in the destination module and a test import the same forwarded name
- **THEN** the source targets the inner file and the test targets the door, without a note

#### Scenario: A dynamic import and a type import

- **WHEN** one file imports the old path with `import("...")` and another with `import("...").T` in type position, and the new path lies in no declared module
- **THEN** both specifiers resolve to the new path after `rewrite`

#### Scenario: A dynamic import into a declared module

- **WHEN** a file outside the destination module imports the old path with `import("...")` and the new path lies in a declared module
- **THEN** the import is unchanged and the importer is kept on the shim

#### Scenario: The door exports the name

- **WHEN** the new path lies in a declared module whose door re-exports the imported value unchanged from the relocated file and an outside source imports only that named value
- **THEN** the import targets the door

#### Scenario: The door lacks the name

- **WHEN** the door does not export a name an outside source imports
- **THEN** the importer keeps the old path and the report lists it as kept on the shim
