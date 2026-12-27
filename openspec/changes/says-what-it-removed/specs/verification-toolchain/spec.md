# Spec Delta

## ADDED Requirements

### Requirement: A run leaves nothing in the temporary folder

The runner SHALL give every check a temporary folder of its own inside the scratch directory of the run, and the checker SHALL be started with it as its temporary folder. The run SHALL remove that directory when it ends, also when a check failed or was stopped at its limit, and when `SIGINT`, `SIGTERM` or `SIGHUP` stops the run, after the running check was ended.

#### Scenario: A run that ends

- **WHEN** a run ends, with or without a check that failed
- **THEN** the temporary folder holds nothing the run or the checker's launcher made there

#### Scenario: A run that is stopped

- **WHEN** the run gets `SIGTERM` while a check works
- **THEN** the check is ended with every process it started, the scratch directory is gone and the exit code is 143
