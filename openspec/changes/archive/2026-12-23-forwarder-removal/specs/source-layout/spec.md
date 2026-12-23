# Spec Delta

## ADDED Requirements

### Requirement: A move of shipped files names the processes to restart

The changelog of a pull request that removes or moves shipped source files SHALL list the old and new paths, and SHALL say that a checkout restarts its sessions, the shared server process and the pulse watch service after the pull, with the command for each.

#### Scenario: A read in an old process

- **WHEN** a process started before the pull loads a moved file at its first use
- **THEN** the read fails or mixes old and new files until the restart, and the changelog says so

#### Scenario: The shared server

- **WHEN** the version did not change and a new session joins a shared server from before the pull
- **THEN** the restart of the session alone does not help, and the changelog gives `o2b mcp shared drain`
