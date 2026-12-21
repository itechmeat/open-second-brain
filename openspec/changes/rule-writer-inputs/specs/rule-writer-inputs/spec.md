# Spec Delta

## Purpose

Define how the rule writers of Open Second Brain receive the claims operations they use, so that loading the rules door loads no claims code.

## ADDED Requirements

### Requirement: Rule writers take claims operations from their caller

The files of `core/rules` SHALL read every claims operation they use from the context their functions already take as `policy`, typed by `RuleClaimsPort` of the rules door, and SHALL import the claims door by type only. The pure claims facts that functions without a context read SHALL come from the `core/text` and `core/paths` doors.

#### Scenario: No value import of the claims door

- **WHEN** the imports of every file under `src/core/rules/` are listed
- **THEN** no file has a value import of the claims door or of a claims file

#### Scenario: The port is a type

- **WHEN** a caller imports `RuleClaimsPort` or `RuleCallerPort` from the rules door
- **THEN** the import is a type import and loads no claims code

### Requirement: Loading the rules door loads no claims code

Loading the rules door SHALL load no file of the claims module. A route that writes rules loads the claims door at its demand point, where its caller composes the operations.

#### Scenario: brain note

- **WHEN** `brain note` runs in a fresh process under the resolve tracer
- **THEN** it loads 516 source files or fewer

#### Scenario: brain_note

- **WHEN** the `brain_note` tool is called in a fresh process under the resolve tracer
- **THEN** it loads 1689 source files or fewer

### Requirement: The test policy carries the claims operations

`testRulePolicy` of the test helpers SHALL carry the policy operations and the claims operations together, typed `RuleCallerPort`, so every test that passes it to a rule writer keeps passing one value.

#### Scenario: A test passes the test policy to a writer

- **WHEN** a test passes `policy: testRulePolicy` to a rule writer that reads a claims operation
- **THEN** the writer finds the operation on the policy it received and the test needs no other change
