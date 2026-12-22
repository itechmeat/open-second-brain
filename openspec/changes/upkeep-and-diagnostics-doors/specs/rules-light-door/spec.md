# Spec Delta

## ADDED Requirements

### Requirement: The rules handle has read groups for upkeep and diagnostics

The rules handle SHALL have the further groups `upkeepRecords`, `upkeepWork`, `diagnosticReads` and `diagnosticWork`, which hold the members the design lists. `upkeepRecords` SHALL load no file of the merge, the extraction or the gates. Every member the handle had before SHALL stay in its group.

#### Scenario: The lint command

- **WHEN** `o2b brain lint --consolidate` opens `upkeepRecords`
- **THEN** `merge.ts` and `extract-signals.ts` are not loaded

#### Scenario: Identical members

- **WHEN** the groups resolve
- **THEN** each member is identical to the export of its file
