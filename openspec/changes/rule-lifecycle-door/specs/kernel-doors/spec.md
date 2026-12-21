# Spec Delta

## ADDED Requirements

### Requirement: The kernel doors hold the policy facts the rule lifecycle reads

The doors of `core/paths` and `core/text` SHALL export, from kernel files with no import outside the kernel, the pure policy facts that `core/rules` reads by value. Each policy file that declared one of these names SHALL keep exporting it by name from the kernel door, so its importers keep the same binding.

#### Scenario: The kernel inventories are checked

- **WHEN** the inventories of the `core/paths` and `core/text` doors are compared with their pinned lists
- **THEN** `core/paths` adds the standing and scoped rule caps, the recoverability vocabulary and `classifyRecoverability`, the destructive blast radius default, the guardrail, most-applied, session and lessons defaults with their bounds, `resolveSessions`, the lessons promotion scopes key and origin, the write approval keys, the review lanes, the vault map setting, path and parser, `BrainConfigError`, `BrainSettingsUnreadableError`, `resolvePermission` and `canonicalPermissionTarget` with their types, and `core/text` adds `WRITE_REFUSAL_NEXT_COMMAND` and `readLabels`, the one reader of a note's labels that the claims and decision model doors re-export by name

#### Scenario: A lowered fact imports a policy file

- **WHEN** a kernel file that holds a lowered fact imports a file outside the kernel
- **THEN** the boundary gate reports the edge
