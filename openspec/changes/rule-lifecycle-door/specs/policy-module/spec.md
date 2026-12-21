# Spec Delta

## ADDED Requirements

### Requirement: The policy handle serves the rule lifecycle by stated members

The door of `core/brain/policy` SHALL add for `core/rules` only three whole-statement types, one handle method and nine group members, and no value export. Each member SHALL take its vault and configuration path from its arguments. The pure facts the rule lifecycle reads SHALL come from the kernel doors, so the static closure of the policy door SHALL NOT grow.

#### Scenario: The door inventory is checked

- **WHEN** the values, whole-statement types, handle methods and group members of the policy door are compared with the pinned inventory
- **THEN** the added types are `RulePolicyPort`, `PermissionDecision` and `LessonsPromotionScopesResolution`, the added method is `rulePolicy`, the settings group adds `loadBrainConfigDetailedAt`, `loadIntegrityConfigSafe`, `loadIntegrityConfigForWrite`, `getBrainSettingAt`, `carryOverBrainSetting`, `resolveLessonsPromotionScopes` and `resolveWriteApprovalLane`, the permissions group adds `loadPermissionsDocumentForAt`, the ledger group adds `appendDecisionLedgerAt`, and the door exports no new value

#### Scenario: The port is opened

- **WHEN** a caller calls `rulePolicy` on an open handle
- **THEN** the settings, permissions and ledger groups load at that demand point and the result holds exactly the members `RulePolicyPort` names

#### Scenario: The door is loaded

- **WHEN** the static closure of the policy door is measured
- **THEN** it equals the closure the policy load test pins, unchanged by this change
