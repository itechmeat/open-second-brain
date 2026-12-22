# Spec Delta

## ADDED Requirements

### Requirement: The rules handle has a read group for the page about the person

The handle `openRules()` returns SHALL have the further read group `personRules`, so that it has 24 groups. It SHALL hold `foldRuleSubjects`, `heldBackFromAboutMe` and `PERSON_FACETS`, and SHALL load `rule-subject.ts` alone. The members SHALL also stay in the group `subjects`, and the door SHALL export the type of the new group.

#### Scenario: The group alone

- **WHEN** the group `personRules` resolves in a fresh process
- **THEN** the only file its method imports is `rule-subject.ts`, and its members are identical to those of `subjects`

#### Scenario: The handle is opened

- **WHEN** `openRules()` returns
- **THEN** its keys are the 23 earlier group names, `personRules` and `groups`, each a function

### Requirement: The view page names leave the rules handle

The group `facts` SHALL no longer hold the 19 view page names and page path checks it took from `gates/view-names.ts` and `gates/view-paths.ts`, which the `core/paths` door exports, and SHALL load neither file. No other member SHALL leave a group. The first 20 groups then hold 281 members, and `facts` holds 17 of 11 files.

#### Scenario: The facts group

- **WHEN** the group `facts` resolves
- **THEN** it holds 17 members of 11 files, and no name that begins with `VIEW_` is among them

#### Scenario: The guard still knows every page

- **WHEN** a note tool names a page of the view inside the vault
- **THEN** the guard of the group `gates` refuses it with the message it had before
