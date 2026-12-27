# Spec Delta

## ADDED Requirements

### Requirement: The policy handle has read groups for upkeep and diagnostics

The policy handle SHALL have the further groups `upkeepSettings`, `diagnosticSettings` and `diagnosticSignals`, which hold the readers the design lists. Each SHALL load only files that a storage report, a pass of the doctor or a repair loads on the base. The scope group SHALL also hold `walkVaultScopePaths`, and the settings group `setBrainSettingAt` and `unsetBrainSettingAt`. Every member the handle had before SHALL stay in its group.

#### Scenario: A storage report

- **WHEN** `o2b brain storage` opens `upkeepSettings`
- **THEN** no file of the write binding group is loaded

#### Scenario: The same results

- **WHEN** each member is called beside the function of its owner
- **THEN** the results are equal

### Requirement: A pass does not load what only a repair reads

The codes of the repairs and the next step of a finding SHALL be in the group `diagnosticSignals` alone.

#### Scenario: A pass without a repair

- **WHEN** `o2b brain health` runs a pass of the doctor
- **THEN** the group `diagnosticSignals` is not opened

### Requirement: Policy errors come from the paths door

The files of the policy module SHALL take `BrainConfigError` and `BrainSettingsUnreadableError` from the `core/paths` door. The forwarding file `src/core/brain/policy/errors.ts` SHALL be gone, and the policy door SHALL export the same classes as before.

#### Scenario: One class

- **WHEN** an error of the settings is compared with the class of both doors
- **THEN** it is an instance of each
