# Spec Delta: pulse-owner-asks

## ADDED Requirements

### Requirement: A watch service that ran before an update runs after it

On macOS the restart SHALL wait until launchd no longer knows the label before it loads the service again, and SHALL try again a bounded number of times. A load that answers an error and starts the service all the same SHALL count as done.

#### Scenario: The label stays for a moment

- **WHEN** launchd still lists the label for 300 ms after the stop
- **THEN** no load is tried in that time, the service runs the new version, and the update succeeds

#### Scenario: The first load fails

- **WHEN** the first load fails with error 5 and the next one succeeds
- **THEN** the service runs and the update succeeds

#### Scenario: A load answers an error and the service runs

- **WHEN** the load answers an error and launchd then lists the service as running
- **THEN** no second load is tried and the update succeeds

#### Scenario: The service is not loaded

- **WHEN** the unit is loaded for the first time and launchd does not know the label
- **THEN** it is loaded at once

### Requirement: An update names a watch service it left down

When a service that ran before the update does not run after it, `o2b update` SHALL print the exact command that starts it, also under `--json`, and SHALL exit 1 unless it exits 4 for an entry changed by hand or 3 for a drift. It SHALL NOT print a restart command for a service that is not loaded.

#### Scenario: Every load fails

- **WHEN** every load fails
- **THEN** the update exits 1 and prints the exact load command

#### Scenario: The unit was removed on purpose

- **WHEN** the update removes a unit because the user turned the watch service off
- **THEN** the service that no longer runs is no failure

#### Scenario: The label never goes

- **WHEN** launchd still lists the label when the wait ends
- **THEN** no load is tried, and the update exits 1 and names the service

#### Scenario: The new service ends at every start on Linux

- **WHEN** systemd reports the restarted unit as waiting for its next start
- **THEN** the update exits 1 and prints the command that starts it

### Requirement: A manager that gives no answer decides nothing alone

An answer of the service manager that proves nothing SHALL NOT make a running service count as lost. Where the manager gives no answer and the service does not answer either, the service SHALL count as lost, and the line SHALL say that the manager did not answer.

#### Scenario: An answer proves nothing

- **GIVEN** a service of this version under a unit that needs no change
- **WHEN** one answer of launchd, or every one from it on, fails without saying that the service or the domain of the user is unknown
- **THEN** the update does not stop or load it and does not call it lost

#### Scenario: Neither the manager nor the service answers

- **WHEN** the restart fails, the service manager gives no answer after it, and the process of the service has ended
- **THEN** the update exits 1, says that the manager does not say whether the service runs, and prints the command that starts it

### Requirement: A unit that goes leaves no loaded agent behind

On macOS the update and `o2b uninstall --apply-local` SHALL remove the file of an agent only once the stop was accepted or launchd says that it does not know the agent. Otherwise the file SHALL stay, so that a later run finds the agent, and the line SHALL say that the agent may still be loaded and name the exact `launchctl bootout` command. The uninstall SHALL then keep the machine-local configuration and exit 1.

#### Scenario: The stop fails and launchd says nothing

- **WHEN** the machine needs the service no more, `launchctl bootout` fails, and launchd does not say that it does not know the agent
- **THEN** the file stays, the line names the command, and a later run whose stop goes through removes the file

#### Scenario: The agent is not loaded

- **WHEN** `launchctl bootout` fails and launchd answers that it does not know the agent
- **THEN** the file is removed

## MODIFIED Requirements

### Requirement: An update says whether the restart took

After a restart the update SHALL read the state again and say "restarted" only when it names a new process of the update's version, else that the restart did not take, with the command to run. When the restart fails, the line SHALL say whether the service runs, or that the service manager does not say so.

#### Scenario: A restart that did not take

- **WHEN** the manager accepts the restart but the old process still runs, or the new one names the old version
- **THEN** the update says the restart did not take and names the command to run

#### Scenario: A load that fails after the stop on macOS

- **WHEN** the agent was booted out and no load of the bounded number goes through
- **THEN** the line of the update says that the service is not running and names the load command
