# Spec Delta

## MODIFIED Requirements

### Requirement: The report states the progress numbers

The program SHALL offer a report form, `bun run boundaries:report`, as text and, with `--json`, as JSON with a schema number. The report SHALL state the counts of files, units, declarations, importers and edges, the cycles of the three edge sets, the direction faults, the reach of each entry unit into `src/core`, the counted uses and the breach records by rule id.

#### Scenario: The JSON form

- **WHEN** `bun run boundaries:report -- --json` runs with a valid catalogue
- **THEN** stdout holds one JSON object and nothing else, with the key `schema` set to the numeric version of the report format

#### Scenario: Reach into the core

- **WHEN** files of an entry unit import files under `src/core`
- **THEN** the report gives, for that entry unit, the number of distinct files under `src/core` it imports

### Requirement: The report is not a gate

The report form SHALL exit with code 0 regardless of findings, with code 1 for extraction errors or a missing or invalid module catalogue, and with code 2 for invalid arguments. These exit rules apply only to the report. CI and the pre-commit hook SHALL run the separate check, which fails on gate findings including extraction errors.

#### Scenario: The catalogue cannot be read

- **WHEN** the report runs with a missing or invalid catalogue
- **THEN** it names the error on stderr, prints no report and exits with code 1

#### Scenario: A tree with direction faults and cycles

- **WHEN** the report runs on a tree that holds direction faults, cycles and counted uses
- **THEN** it prints them and exits with code 0

#### Scenario: An unknown argument

- **WHEN** the script is started with no argument or with an argument it does not know
- **THEN** it prints a usage line on stderr, nothing on stdout, and exits with code 2

#### Scenario: The real tree gains an unresolved import

- **WHEN** a later change leaves an unresolved relative import in `src/`
- **THEN** the report command exits with code 1 and names it, the report tests still pass and the gate fails
