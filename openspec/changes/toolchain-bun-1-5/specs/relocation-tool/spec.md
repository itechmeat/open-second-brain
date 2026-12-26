# Spec Delta: relocation-tool

## MODIFIED Requirements

### Requirement: The first step updates references that are not imports

`move` SHALL rewrite, in a fixed reference set of the repository, the old path written relative to the repository root, matched as a whole path, and in test files the first argument of `mock.module` that resolves to the old path. This pass SHALL skip shims, declarations, the baseline, history, generated files, released-store fixtures and data containing NUL or invalid UTF-8. The report SHALL identify unreadable mock arguments and declarations naming plan paths.

#### Scenario: A generated bundle depends on a moved file

- **WHEN** either endpoint is reachable from `src/openclaw/index.ts`
- **THEN** each step lists `bunx bun@1.5.0 run build:openclaw` without editing the bundle, `move` and `remove` list manifest regeneration and `move` and `rewrite` list formatting

#### Scenario: A longer path that starts with the old one

- **WHEN** a document names `src/core/a/read.ts` and `src/core/a/read.ts.bak`, and the first is moved
- **THEN** only the first mention is rewritten

#### Scenario: A mock path held in a constant

- **WHEN** a test passes to `mock.module` a constant of the same file whose value is the relative path of the moved file
- **THEN** the value of the constant becomes the relative path of the new location

#### Scenario: A dated note

- **WHEN** a file under an excluded history directory names the old path
- **THEN** it is unchanged
