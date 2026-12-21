# Spec Delta

## Purpose

Open Second Brain exposes policy and permission decisions through a portable tier 1 module. The same decisions apply across the command line and MCP, with authority and state supplied by the caller.

## ADDED Requirements

### Requirement: Claims capabilities behind the handle

The binding group of the policy handle SHALL carry `governCallerNamedWritePath`, and its settings group `loadBrainConfig`, `loadGuardrailsConfigSafe`, `writeSharedSettingEntries` and `DEFAULT_BRAIN_CONFIG`, as stated contract additions that a caller passes to `core/claims`. Each SHALL load with its group at the demand point, so importing the door loads only its pinned closure.

#### Scenario: A caller passes the write check

- **WHEN** a label or attribute command writes a caller-named note path
- **THEN** it takes `governCallerNamedWritePath` from the binding group of a policy handle and passes it to claims, and a path the binding refuses is refused with the same error as before

#### Scenario: The door stays light

- **WHEN** the static closure of the policy door is measured
- **THEN** it holds only its pinned policy files and declared kernel doors, and the five new settings and binding members load only with their groups

### Requirement: Pure policy facts live in the kernel

The stance primitives, the schema vocabulary, the defaults of the health block and the brain log event kinds SHALL live in `core/paths`, and the untrusted-source fence and intake facts, the schema token grammar, the setting key, the collision command, the similarity primitives and the untrusted-text neutralizer in `core/text`. A policy file keeping a lowered fact SHALL import it from its door and re-export it; a moved file is imported through its door.

#### Scenario: Claims takes a pure fact

- **WHEN** a file of `core/claims` or `core/decision-model` needs one of these facts
- **THEN** it imports the kernel door, and the boundary gate reports no inner edge into the policy module
