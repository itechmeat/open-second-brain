# Spec Delta

## ADDED Requirements

### Requirement: The policy handle has read groups for upkeep and diagnostics

The policy handle SHALL have the further groups `upkeepSettings` and `diagnosticSettings`, which hold the readers the design lists. Each SHALL load only files that a storage report, or a pass of the doctor, loads on the base. The scope group SHALL also hold `walkVaultScopePaths`, and the settings group `setBrainSettingAt` and `unsetBrainSettingAt`. Every member the handle had before SHALL stay in its group.

#### Scenario: A storage report

- **WHEN** `o2b brain storage` opens `upkeepSettings`
- **THEN** no file of the write binding group is loaded

#### Scenario: The same results

- **WHEN** each member is called beside the function of its owner
- **THEN** the results are equal

### Requirement: Policy errors come from the paths door

The files of the policy module SHALL take `BrainConfigError` and `BrainSettingsUnreadableError` from the `core/paths` door. The forwarding file `src/core/brain/policy/errors.ts` SHALL be gone, and the policy door SHALL export the same classes as before.

#### Scenario: One class

- **WHEN** an error of the settings is compared with the class of both doors
- **THEN** it is an instance of each
