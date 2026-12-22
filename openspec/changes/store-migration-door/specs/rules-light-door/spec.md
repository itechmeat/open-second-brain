# Spec Delta

## MODIFIED Requirements

### Requirement: The handle has its pinned groups

The handle `openRules()` returns SHALL have the method `groups` and one method per group, 23 in all: `facts`, `signals`, `preferencePages`, `preferences`, `pages`, `pageRecords`, `gates`, `checks`, `vaultMap`, `subjects`, `evidence`, `lifecycle`, `expiry`, `digests`, `capture`, `extraction`, `standing`, `trust`, `mirror`, `prefilter`, `retrieval`, `recordReads` and `preferenceText`, each typed by the group interface of its name. `vaultMap` SHALL load `gates/role-tokens.ts` alone and `pageRecords` SHALL load `memory-page-records.ts` alone.

#### Scenario: The handle is opened

- **WHEN** `openRules()` returns
- **THEN** its keys are the 23 group names and `groups`, each a function

## ADDED Requirements

### Requirement: The preference bodies have a read group

The group `preferenceText` SHALL be a read group that holds `preferencePageBody` and `withPreferenceProse`, each the identical binding `preference-body.ts` declares, and its method SHALL import that file alone.

#### Scenario: A legacy page is written back

- **WHEN** a caller loads the group `preferenceText` in a fresh process
- **THEN** `preference.ts` is not loaded for it, and both members are identical to those of the group that held them before
