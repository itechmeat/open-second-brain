# store-migration-verification Specification

## Purpose

The store migration of Open Second Brain, an irreversible protocol, is checked against a design model over every order of events inside a stated bound, with seeded faults, kept traces and a replay that tie the model to the code.

## Requirements

### Requirement: The store migration protocol is model-checked

Each of the twelve properties of the store migration SHALL have a source in the product documentation, a hand-written pair that differs in one fact, a negative control, a witness, a seeded fault aimed at the guard it names and generator counters that show each side of its pair is reached. Its invariant SHALL report `PASS`, and its control and its witness SHALL report `FAIL`.

#### Scenario: The twelve properties

- **WHEN** the checks of the protocol are listed
- **THEN** they are an invariant, a control and a witness for each of: the held gate, one runner per vault, backup before import, import once, the later machine's wait for the cut, removal after a verified copy, removal after the whole cohort, nothing leaving unkept, late lines before removal, late lines once, rollback once, and a whole restore

#### Scenario: A generator that misses a situation

- **WHEN** the generator of a property reaches one side of its pair in fewer generated histories than its threshold
- **THEN** the counter of that property fails its test, although no generated history broke the property

#### Scenario: A control equal to its invariant

- **WHEN** the control of a property is replaced by its invariant
- **THEN** that check reports `PASS` against an expected `FAIL` and the run exits 1

#### Scenario: An inconclusive check

- **WHEN** a check times out or ends without its expected marker
- **THEN** the leg of the protocol fails

### Requirement: Each seeded fault is caught by its own property

Every seeded fault SHALL be a patch of the guard its property names, applied to a disposable copy, and the test of that property SHALL report the named wrong result on the patched code and pass on the clean code.

#### Scenario: The marker written too early

- **WHEN** the patch that writes the removal marker before every root reached the archive is applied
- **THEN** the property that nothing leaves unkept reports its wrong result

#### Scenario: A patch that does not apply

- **WHEN** a fault patch no longer applies to the code
- **THEN** its test fails, because a patch that is not applied proves nothing

### Requirement: Kept migration traces are re-derived and replayed

Kept traces SHALL be re-derived from the current model by a check that writes nothing, and replayed against the migration code through its exported entry points on temporary vaults, with the legacy tree, the archive, the gate, the journals, the run phase, the markers and the store records compared after every step.

#### Scenario: A stale trace

- **WHEN** the model changes an action a kept trace exercises
- **THEN** the rederivation fails

#### Scenario: A wrong intermediate step

- **WHEN** the code differs from a trace in one intermediate field and agrees in its final state
- **THEN** the replay fails at that step

#### Scenario: No seam for the replay

- **WHEN** the replay needs a crash between two writes
- **THEN** it reaches that state through the existing interruption hooks or an isolated copy, and the product gains no seam for it

### Requirement: The migration checks fit their leg

The warm time of the model checks of the store migration and of its trace rederivation SHALL stay within the budget the rules of protocol verification give the verification leg, or the one job, that runs them, without a lowered bound.

#### Scenario: A sum over the limit

- **WHEN** the measured sum exceeds that budget
- **THEN** the acceptance of the change that adds the checks fails until an escalation is applied and stated as a contract change
