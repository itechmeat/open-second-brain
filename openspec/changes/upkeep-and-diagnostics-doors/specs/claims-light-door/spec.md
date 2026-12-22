# Spec Delta

## ADDED Requirements

### Requirement: The claims handle has read groups for upkeep and diagnostics

The claims handle SHALL have the further groups `upkeepScan`, `upkeepReads`, `upkeepWork` and `diagnosticReads`, which hold the members the design lists. Each SHALL load only files its first route loads on the base. Every member the handle had before SHALL stay in its group.

#### Scenario: A hygiene scan

- **WHEN** the scan opens `upkeepScan`
- **THEN** the traced total is not above the base

#### Scenario: Identical members

- **WHEN** the groups resolve
- **THEN** each member is identical to the export of its file
