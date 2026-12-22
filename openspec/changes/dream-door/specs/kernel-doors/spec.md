# Spec Delta

## ADDED Requirements

### Requirement: The paths door holds the names of a dream session

The `core/paths` door SHALL export the marker of a dream session, the functions that read it and the names of the session's server, each the binding of a file the module has already. Their values SHALL not change.

#### Scenario: The names

- **WHEN** the test of the kernel doors reads the `core/paths` door
- **THEN** it holds `DREAM_RUN_ENV`, `DREAM_TOKEN_ENV`, `DREAM_SESSION_WORD`, `insideDreamSession`, `dreamSessionLine`, `dreamSessionRunOf`, `beginsWithDreamSessionLine`, `DREAM_WORK_TAKE`, `DREAM_WORK_ANSWER`, `DREAM_WORK_FINISH`, `DREAM_EXECUTOR_TOOLS` and `DREAM_EXECUTOR_SERVER_NAME`

#### Scenario: A transcript is captured

- **WHEN** the sessions module asks whether a transcript belongs to a dream session
- **THEN** it reads the marker from the `core/paths` door, and its declaration names no file of `core/dream`

### Requirement: The paths door holds the vocabulary of a daily pass

The `core/paths` door SHALL export the names of the owner files, the steps, the gates, the two refusal codes and the two rollup thresholds of a daily pass, each the binding of a file the module has already. Their values SHALL not change.

#### Scenario: The names

- **WHEN** the test of the kernel doors reads the `core/paths` door
- **THEN** it holds `DREAM_OWNER_STATE_DIR`, `DREAM_PASS_LOCK`, `DREAM_STEP`, `DREAM_STEP_RUNNABLE`, `DREAM_GATE`, `DREAM_GATE_NAMES`, `DREAM_NOT_OWNER_CODE`, `DREAM_REPLAY_BEHIND_CODE`, `DEFAULT_FACT_ROLLUP_THRESHOLD` and `DEFAULT_ROLLUP_IDENTITY_THRESHOLD`

#### Scenario: A name is read while a table is built

- **WHEN** the tool schemas, the usage lines or the configuration template load
- **THEN** no file of `core/dream` is loaded for one of these names

### Requirement: The text door describes a JSON value

The `core/text` door SHALL export `describe`, the description of a JSON value that the policy module and the daily pass print. Its results SHALL not change.

#### Scenario: A refused setting

- **WHEN** a setting has a value of the wrong type
- **THEN** the message describes that value in the words it had before
