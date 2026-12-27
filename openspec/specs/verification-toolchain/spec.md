# verification-toolchain Specification

## Purpose

The folder, the pinned tools, the runner, the CI job and the rules for the formal verification of protocol modules of Open Second Brain, proven on one sample model with a negative control.

## Requirements

### Requirement: Verification material lives outside the published package

Models, their control modules and their lists of checks SHALL live under the top-level folder `verification/`, one folder per protocol, and nothing under it SHALL be part of the published package. The model checker and the property library SHALL be development dependencies pinned to exact versions.

#### Scenario: The package is packed

- **WHEN** the package is packed after this change
- **THEN** the list of packed paths is the same as before and holds no path under `verification/`

#### Scenario: A version range

- **WHEN** the entry of the model checker or of the property library in `package.json` is written with a range
- **THEN** the test of the exact development dependency pins fails

### Requirement: Every check ends in exactly one result word

The runner SHALL run each listed check once at its bound with pinned Quint. Exit 0 with the success marker SHALL yield `PASS`. A nonzero exit with the violation marker, exact definition at an identifier boundary at line end and a fresh ITF object with a nonempty `states` array SHALL yield `FAIL`. All other results, including timeouts, errors and conflicting evidence, SHALL yield `INCONCLUSIVE`.

#### Scenario: Checker isolation

- **WHEN** the runner starts a check
- **THEN** it clears `FORCE_COLOR`, sets `NO_COLOR=1`, combines both streams after removing ANSI CSI escapes and reserves a unique unused ITF path

#### Scenario: A violation in the initial state

- **WHEN** the checker exits nonzero with the violation marker, the checked name and a one-state trace
- **THEN** the word is `FAIL`

#### Scenario: The second check produces no states

- **WHEN** one check writes a counterexample and the next reports a violation but writes no trace or `{"states":[]}`
- **THEN** the second word is `INCONCLUSIVE` even with the same checked name

#### Scenario: Colour and stream choice

- **WHEN** the violation marker and exact definition are on different output streams with ANSI colour and the exit and trace establish a violation
- **THEN** the result remains `FAIL`

#### Scenario: The checker reports an error with the exit code of a violation

- **WHEN** the checker exits with the code it also uses for a violation and prints an error about an unknown name
- **THEN** the check is `INCONCLUSIVE`

#### Scenario: A violation of another definition

- **WHEN** the output reports a violation and names `other_atMostOneHolder` for the check of `atMostOneHolder`
- **THEN** the check is `INCONCLUSIVE`

#### Scenario: Output with carriage returns

- **WHEN** the output of the checker ends its lines with a carriage return and a line feed
- **THEN** the check gets the same word as with line feeds alone

### Requirement: The run succeeds only when every check has its expected word

An invariant SHALL be expected to `PASS`, and a negative control and a witness SHALL be expected to `FAIL`. An ordinary run SHALL succeed only when every check has its expected word, SHALL name every check that has another, and SHALL never repeat a check to obtain a better word.

#### Scenario: A negative control passes

- **WHEN** the control module of an invariant passes the check
- **THEN** the run fails and names that control

#### Scenario: A witness passes

- **WHEN** the history an invariant is about cannot be reached at the bound
- **THEN** the run fails and names that witness

#### Scenario: An invariant is inconclusive

- **WHEN** the check of an invariant runs into its timeout
- **THEN** the run fails

### Requirement: An invariant without a negative control and a witness is refused

Before running any check, the runner SHALL validate arguments, a nonempty protocol selection and every selected list. Each list SHALL be present and nonempty with exact fields, unique IDs and existing model files within the protocol. Each invariant SHALL have both a control and a witness. Each control and witness SHALL name an invariant in its list and share its bound. Invalid input SHALL exit 2 without starting Quint.

#### Scenario: Nothing to check

- **WHEN** `verification/` is missing or has no protocol directories, a selected list is empty or a listed file is missing
- **THEN** the runner exits 2 with zero checks run, including when an earlier list is valid

#### Scenario: Invalid selection

- **WHEN** `--only` names an unknown directory or a path outside a single safe component, or accompanies `--self-test`
- **THEN** the runner exits 2 without invoking Quint

#### Scenario: An invariant alone

- **WHEN** a list holds one invariant and nothing that guards it
- **THEN** the runner exits with the code for a refused list and starts no check

#### Scenario: A control at a smaller bound

- **WHEN** a control states fewer steps than the invariant it guards
- **THEN** the list is refused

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

### Requirement: The sample model has an invariant, a negative control and a witness

The repository SHALL hold one sample protocol whose model passes its invariant at a stated bound, whose control module reuses the model with one rule weakened and fails that invariant with a counterexample, and whose witness shows that the state the invariant restricts is reached.

#### Scenario: The sample in CI

- **WHEN** the job runs the sample
- **THEN** the invariant is `PASS`, the control is `FAIL` and the witness is `FAIL`, each with its expected word

### Requirement: The property library is proven with a seeded fault

The ordinary test suite SHALL hold one sample property over generated command sequences, with a fixed seed and number of runs, that holds for a correct implementation, is reported as failed with a shrunk counterexample for an implementation with a seeded fault, and asserts that the generator reached the situation the property is about. The suite SHALL prove the counter itself with a generator that cannot reach that situation.

#### Scenario: The seeded fault

- **WHEN** the property runs over the implementation without its guard
- **THEN** it fails, and the shrunk counterexample is two acquisitions by different workers

#### Scenario: A generator that misses the situation

- **WHEN** the counting function is given a generator that never produces a second worker
- **THEN** the count is below the threshold the property asserts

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

### Requirement: The same tests on every platform

The tests of the runner and the property sample SHALL need neither the model checker nor Java nor the network, and SHALL run in every test shard, Windows included. The model check itself SHALL run on Linux.

#### Scenario: The Windows shards

- **WHEN** the suite runs on Windows
- **THEN** the tests of the runner pass with a stand-in for the checker, and no test starts the real one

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
