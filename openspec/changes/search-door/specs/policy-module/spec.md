# Spec Delta

## ADDED Requirements

### Requirement: The policy handle has read groups for search

The policy handle SHALL have two further groups. `settingReads` SHALL hold `loadIntegrityConfigSafe`, `readBrainSettingsFromStore` and `readSettingsInStore`, the operation of `load.ts` that takes its vault and configuration path as arguments, and SHALL load `load.ts` and `settings-source.ts` only. `checkpoint` SHALL hold `throwIfAborted` and load no file beyond the door. The group `scope` SHALL also hold `admitToIndex`. Every member the handle had before SHALL stay in its group.

#### Scenario: A pack stamp reads settings

- **WHEN** a caller loads the group `settingReads` in a fresh process
- **THEN** no file of the settings writer, the permission ledger, the freeze or the protection is loaded

#### Scenario: The walk scope

- **WHEN** the group `scope` resolves
- **THEN** it holds `admitToIndex` with the binding `src/core/brain/policy/vault-scope/index-admission.ts` declares, and no hook or route loads a file it did not load on the base
