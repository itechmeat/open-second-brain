# shared-process-switch Specification

## Purpose

How the shared server process is switched on, and which commands never join it.

## Requirements

### Requirement: Every launcher reads the switch alike
`scripts/o2b`, `scripts/o2b-mcp`, their Windows twins and the commands of a registry install SHALL decide by one rule whether a session joins the shared process. The watch service, the doctor and the update SHALL read the switch by the same rule; the watch service SHALL run by itself where the install holds no forwarder and the variable does not say on. An absent switch SHALL mean off on every system. A session that lost its process SHALL read the switch again before it joins another one.

#### Scenario: A registry install with the switch on
- **WHEN** `o2b mcp` of an install from the package registry starts with the switch on and the forwarder of the platform is in the package
- **THEN** the session is served by the shared process

#### Scenario: Switched off
- **WHEN** `OPEN_SECOND_BRAIN_SHARED_SERVER` is `off`, `0`, `false` or `no`
- **THEN** every session runs a server of its own and nothing of the shared process starts

#### Scenario: Switched off for the machine
- **WHEN** the machine configuration says `mcp_shared_server: off` and no variable is set
- **THEN** every session of every host runs a server of its own

#### Scenario: No forwarder for the platform
- **WHEN** the switch is on and the package holds no forwarder for the platform
- **THEN** the session runs a server of its own, and `o2b doctor` says why

### Requirement: What is not a session never joins
A management command, an HTTP server, a probe, a connection check and a help request SHALL start no shared process and join none, with every value of the switch.

#### Scenario: A probe
- **WHEN** `o2b mcp --probe` runs with the switch on
- **THEN** no shared process is started
