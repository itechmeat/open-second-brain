# Spec Delta

## MODIFIED Requirements

### Requirement: The CI job is proven able to fail

On every pull request the Linux verification SHALL check every protocol and run `--self-test` on a temporary sample copy with the known-bad control substituted for the invariant. The self-test SHALL exit 0 only if the ordinary verdict would be exit 1 and all three checks report `FAIL`. Every leg SHALL cache the temporary Quint home by platform and Apalache version, preserve the runner exit status, log the JSON report and upload it even on failure.

#### Scenario: Temporary files on failure

- **WHEN** a check times out during the self-test
- **THEN** the runner removes every temporary trace and the copied sample directory before returning

#### Scenario: An inconclusive companion check

- **WHEN** the bad invariant is caught but either the control or the witness is inconclusive
- **THEN** the self-test exits 1 and the tracked sample remains unchanged

#### Scenario: A failed ordinary run

- **WHEN** the ordinary runner emits a JSON report and exits 1
- **THEN** the job fails and the report is available in the log and as an artifact

#### Scenario: The seeded fault is caught

- **WHEN** the self-test runs with the pinned tools
- **THEN** the altered invariant, control and witness each report `FAIL` and the self-test succeeds

#### Scenario: The checker cannot run

- **WHEN** the checker cannot be started during the self-test
- **THEN** the bad model is `INCONCLUSIVE` and the self-test fails

### Requirement: The rules of protocol verification are a tracked page

A page under `docs/` SHALL state: what a model must cover, when a property is acceptable, how a seeded fault is staged before and after the module is declared, how a trace is replayed and rederived, the three result words and what makes a result inconclusive, which changes weaken a check and are stated as contract changes, the time budget of each verification leg, when tier 2 evidence must land, and the layout of a protocol folder. The page SHALL be linked from the documentation index.

#### Scenario: A model that forbids the bad step by assumption

- **WHEN** a model's transition rule already excludes the step its invariant forbids
- **THEN** the page's rules do not accept the invariant, because its negative control or its witness cannot be given

#### Scenario: The checks outgrow the job

- **WHEN** the warm time of the model checks one leg runs, of a protocol or of one part of a divided list, and trace rederivation, or of the self-test, exceeds half of the timeout in force of the leg that runs it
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

#### Scenario: A second protocol joins

- **WHEN** a change adds the checks of a second protocol
- **THEN** the page measures that protocol against the budget of its own leg and leaves the budget of the first protocol untouched

## ADDED Requirements

### Requirement: Each protocol is checked in a leg of its own

The verification SHALL list the protocol folders of the tree at run time and check each in a leg of its own, with the self-test in a further leg and a report named per leg. The result named `verification` SHALL always run and SHALL succeed only when the listing, every protocol leg and the self-test leg succeeded; a skipped or cancelled leg and an empty list SHALL fail it. One failed leg SHALL NOT cancel the others.

#### Scenario: A new protocol folder

- **WHEN** a change adds a folder with a list of checks under the verification folder and does not touch the workflow
- **THEN** the next run checks that protocol in a leg of its own

#### Scenario: A protocol no leg ran

- **WHEN** one protocol leg did not report success
- **THEN** the result named `verification` fails

#### Scenario: A leg fails and the aggregate would be skipped

- **WHEN** a protocol leg fails, so that a job which only needs it would be skipped
- **THEN** the result named `verification` still runs and reports a failure, never a skip

#### Scenario: A cancelled leg

- **WHEN** a leg is cancelled
- **THEN** the result named `verification` fails

#### Scenario: No protocol is listed

- **WHEN** the listing finds no protocol folder
- **THEN** the result named `verification` fails

#### Scenario: Two legs upload a report

- **WHEN** two protocol legs finish
- **THEN** each report is kept under a name that holds its protocol

### Requirement: A divided list is checked part by part

Where the checks of a protocol name parts, the verification SHALL check each part in a leg of its own in place of one leg for the protocol, and the parts together SHALL hold every check of the list once. A control and a witness SHALL be in the part of their invariant. An invariant that is checked in parts of its initial states SHALL keep its bound, and every initial state SHALL be in exactly one part.

#### Scenario: A list divided into parts

- **WHEN** the checks of a protocol name two parts
- **THEN** the next run checks each part in a leg of its own, and no check of the list is left out
