# verification-toolchain Specification Delta

## MODIFIED Requirements

### Requirement: The rules of protocol verification are a tracked page

A page under `docs/` SHALL state: what a model must cover, when a property is acceptable, how a seeded fault is staged before and after the module is declared, how a trace is replayed and rederived, the three result words and what makes a result inconclusive, which changes weaken a check and are stated as contract changes, the time budget of the verification job, when tier 2 evidence must land, and the layout of a protocol folder. The page SHALL be linked from the documentation index.

#### Scenario: A model that forbids the bad step by assumption

- **WHEN** a model's transition rule already excludes the step its invariant forbids
- **THEN** the page's rules do not accept the invariant, because its negative control or its witness cannot be given

#### Scenario: The checks outgrow the job

- **WHEN** the warm time of the model checks, their self-test and the trace rederivation exceeds half of the verification job's timeout in force
- **THEN** the page makes the acceptance of the change that adds or alters the checks fail, lists the three escalations of the pulse verification pilot, each stated as a contract change, and never permits a lower bound to fit the time

#### Scenario: A guided run that stops early

- **WHEN** the checker ends a guided run before its schedule is exhausted and still exits 0
- **THEN** the page's rules make the export of that trace fail

#### Scenario: One model file cannot be checked in time

- **WHEN** a protocol's invariants cannot all be checked from one model file within the budget
- **THEN** the page permits one file per invariant with shared definitions beside them, named per check in `checks.json`

#### Scenario: The replay of a declared module

- **WHEN** the module that owns a modelled protocol is declared
- **THEN** the page requires its replay to reach the code only through the module's door, with the names the replay needs on that door

#### Scenario: A seeded fault in a declared module

- **WHEN** a seeded fault patches a file of a declared module
- **THEN** the page requires the fault to run in a disposable copy of the tracked tree, since the replay reaches the patched file only through the door

#### Scenario: When tier 2 evidence lands

- **WHEN** a tier 2 module is declared
- **THEN** the page requires its model, checks and replay to be complete no later than the declaring pull request, which moves the replay to the door
