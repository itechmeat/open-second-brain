# Spec Delta

## ADDED Requirements

### Requirement: The paths door holds the page names and page path checks of the view

The `core/paths` door SHALL export the names of the pages and folders the human view writes, the name of its folder of device-local state, and the checks of a page path that were declared in `src/core/rules/gates/view-names.ts` and `src/core/rules/gates/view-paths.ts`. They SHALL be declared in `src/core/paths/view-target.ts`, so the door loads no file more. The two former files SHALL be gone, with no forwarding file.

#### Scenario: The same values

- **WHEN** the test compares each exported name with the value it had in its former file
- **THEN** all are equal, and each check gives the same answer for its table of page paths

#### Scenario: The door grows no file

- **WHEN** the load of a hook that uses only the `core/paths` door is measured
- **THEN** its total equals the base

#### Scenario: A link in a page path

- **WHEN** a folder on the way to a page is a symbolic link that leaves the view folder
- **THEN** `pageFileInside` returns `null`, as before
