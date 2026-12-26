# running-version-readout Specification

## Purpose

How the owner sees that the background network server of Open Second Brain is older than the installed version.

## Requirements

### Requirement: Two versions and one flag

`o2b mcp http status` SHALL show the version the running server stated about itself beside the installed version, and SHALL say `restart needed` exactly when the two differ. With `--json` it SHALL give `running_version`, `installed_version` and `restart_needed`. `o2b doctor` SHALL say the same when a background server was started on this machine, and SHALL print no line about it otherwise.

#### Scenario: Started before an update
- **WHEN** the server runs 2.6.4 and 2.7.0 is installed
- **THEN** status shows both versions and `restart needed`

#### Scenario: Restarted after the update
- **WHEN** `o2b mcp http restart` ran after the update
- **THEN** status shows the same version twice and no flag

### Requirement: The readout changes nothing

The readout SHALL restart nothing. With no background server running it SHALL say so and show no running version. The unauthenticated health answer SHALL NOT name a version.

#### Scenario: Nothing runs
- **WHEN** no background server runs
- **THEN** status says so, `running_version` is null and `restart_needed` is false
