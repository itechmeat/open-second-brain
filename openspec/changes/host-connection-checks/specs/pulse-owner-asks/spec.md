# Spec Delta: pulse-owner-asks

## ADDED Requirements

### Requirement: A watch service that ran before an update runs after it

On macOS the restart SHALL wait until launchd no longer knows the label before it loads the service again, and SHALL try again a bounded number of times. When a service that ran before the update does not run after it, `o2b update` SHALL exit 1 and print `launchctl bootstrap gui/<uid> <plist>` with the real values. It SHALL NOT print a restart command for a service that is not loaded.

#### Scenario: The label stays for a moment

- **WHEN** launchd still lists the label for 300 ms after the stop
- **THEN** no load is tried in that time, the service runs the new version, and the update succeeds

#### Scenario: The first load fails

- **WHEN** the first load fails with error 5 and the next one succeeds
- **THEN** the service runs and the update succeeds

#### Scenario: Every load fails

- **WHEN** every load fails
- **THEN** the update exits 1 and prints the exact load command

#### Scenario: The service is not loaded

- **WHEN** the unit is loaded for the first time and launchd does not know the label
- **THEN** it is loaded at once

#### Scenario: The unit was removed on purpose

- **WHEN** the update removes a unit because the user turned the watch service off
- **THEN** the service that no longer runs is no failure

#### Scenario: The label never goes

- **WHEN** launchd still lists the label when the wait ends
- **THEN** no load is tried, and the update exits 1 and names the service
