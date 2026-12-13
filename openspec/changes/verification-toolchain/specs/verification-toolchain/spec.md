# Spec Delta

## Purpose

The folder, the pinned tools, the runner, the CI job and the rules for the formal verification of protocol modules of Open Second Brain, proven on one sample model with a negative control.

## ADDED Requirements

### Requirement: Verification material lives outside the published package

Models, their control modules and their lists of checks SHALL live under the top-level folder `verification/`, one folder per protocol, and nothing under it SHALL be part of the published package. The model checker and the property library SHALL be development dependencies pinned to exact versions.

#### Scenario: The package is packed

- **WHEN** the package is packed after this change
- **THEN** the list of packed paths is the same as before and holds no path under `verification/`

#### Scenario: A version range

- **WHEN** the entry of the model checker or of the property library in `package.json` is written with a range
- **THEN** the change does not meet this requirement

### Requirement: Every check ends in exactly one result word

The runner SHALL run every listed check with the pinned bounded model checker at the bound the list states and SHALL give it exactly one of `PASS`, `FAIL` and `INCONCLUSIVE`. `FAIL` SHALL be given only for a counterexample that names the checked definition and was written as a trace; an error, a timeout, a checker that did not start and output the runner does not recognise SHALL be `INCONCLUSIVE` and never `PASS` or `FAIL`.

#### Scenario: The checker reports an error with the exit code of a violation

- **WHEN** the checker exits with the code it also uses for a violation and prints an error about an unknown name
- **THEN** the check is `INCONCLUSIVE`

#### Scenario: A violation of another definition

- **WHEN** the output reports a violation and names another definition than the one the check asked for
- **THEN** the check is `INCONCLUSIVE`

#### Scenario: Output with carriage returns

- **WHEN** the output of the checker ends its lines with a carriage return and a line feed
- **THEN** the check gets the same word as with line feeds alone

### Requirement: The run succeeds only when every check has its expected word

An invariant SHALL be expected to `PASS`, and a negative control and a witness SHALL be expected to `FAIL`. The runner SHALL succeed only when every check has its expected word, SHALL name every check that has another, and SHALL never repeat a check to obtain a better word.

#### Scenario: A negative control passes

- **WHEN** the control module of an invariant passes the check
- **THEN** the run fails and names that control: the model cannot be made to fail, so its pass proves nothing

#### Scenario: A witness passes

- **WHEN** the history an invariant is about cannot be reached at the bound
- **THEN** the run fails and names that witness

#### Scenario: An invariant is inconclusive

- **WHEN** the check of an invariant runs into its timeout
- **THEN** the run fails

### Requirement: An invariant without a negative control and a witness is refused

The runner SHALL refuse a list of checks, before it runs any of them, when an invariant has no negative control or no witness, when a control or a witness names no invariant of the list or has another bound than its invariant, when an entry has an unknown or a missing key, or when a protocol folder has no list.

#### Scenario: An invariant alone

- **WHEN** a list holds one invariant and nothing that guards it
- **THEN** the runner exits with the code for a refused list and starts no check

#### Scenario: A control at a smaller bound

- **WHEN** a control states fewer steps than the invariant it guards
- **THEN** the list is refused

### Requirement: The CI job is proven able to fail

A CI job on Linux SHALL run the runner on every list of the repository on every pull request, and SHALL then run a self-test in which the sample's known-bad control module is declared as an invariant, in a temporary copy. The self-test SHALL succeed only when the runner reported that check as `FAIL` and failed the run.

#### Scenario: The seeded fault is caught

- **WHEN** the self-test runs with the pinned tools
- **THEN** the bad model is reported as `FAIL`, and the self-test succeeds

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

A page under `docs/` SHALL state, as rules of the repository: what a model must cover, when a property is acceptable, how a trace is replayed, the three result words and what makes a result inconclusive, which changes weaken a check and are stated as contract changes, and the layout of a protocol folder. The page SHALL be linked from the documentation index.

#### Scenario: A model that forbids the bad step by assumption

- **WHEN** a model's transition rule already excludes the step its invariant forbids
- **THEN** the page's rules do not accept the invariant, because its negative control or its witness cannot be given

### Requirement: The same tests on every platform

The tests of the runner and the property sample SHALL need neither the model checker nor Java nor the network, and SHALL run in every test shard, Windows included. The model check itself SHALL run on Linux.

#### Scenario: The Windows shards

- **WHEN** the suite runs on Windows
- **THEN** the tests of the runner pass with a stand-in for the checker, and no test starts the real one
