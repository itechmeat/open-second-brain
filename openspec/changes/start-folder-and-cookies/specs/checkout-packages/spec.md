# Spec Delta: checkout-packages

## Purpose

How a checkout of Open Second Brain whose packages are missing, for example after an update that replaced its folder, gets them.

## ADDED Requirements

### Requirement: Whoever starts first installs what is missing

A launcher, a hook and a command registered in a host SHALL install the packages of the checkout when they are missing, with the versions of the lock file. A root inside a `node_modules` folder SHALL be left alone, because a package manager installed it.

#### Scenario: Each launcher in a checkout without packages

- **GIVEN** a copy of the checkout without `node_modules`
- **WHEN** a launcher, a hook, or the command registered for Hermes or Grok Build starts in it
- **THEN** the packages are installed, and the command or the hook does its work

#### Scenario: An install that cannot run

- **WHEN** the installation fails
- **THEN** the person is told which command to run by hand, and a hook still ends without an error for its host

### Requirement: The hooks share one installation

Hooks that start together SHALL start one installation. It SHALL go on when the host ends a hook, and a claim whose holder no longer runs SHALL be taken over. An unfinished folder SHALL never stand where the packages belong.

#### Scenario: Six hooks at once

- **WHEN** six hooks of a session start in a checkout without packages
- **THEN** one installation runs, and each hook does its work

#### Scenario: A holder that was ended

- **GIVEN** a claim of a process that no longer runs
- **WHEN** the next hook starts
- **THEN** it installs the packages

### Requirement: A hook stays within the limit of its host

A hook SHALL wait for the installation no longer than its host allows, with room for its own work, and SHALL run either way.

#### Scenario: The shortest limit

- **WHEN** a hook that also runs at the end of a session waits for an installation that does not end
- **THEN** it stops waiting after two seconds, one second before the limit
