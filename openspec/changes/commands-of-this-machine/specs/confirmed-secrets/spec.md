# Spec Delta

## ADDED Requirements

### Requirement: What a secret may start is confirmed on each machine

A stored secret SHALL be used to start a command only where its environment variable and its list of allowed commands, as they stand in the store, were set or confirmed on this machine. A secret that is not confirmed SHALL start nothing: the call is refused before the key is read, the refusal is recorded, and it names the call that confirms it. Listing a secret and reading its value for a setting of this machine SHALL need no confirmation.

#### Scenario: A secret that came with a vault

- **WHEN** a vault with a stored secret is used on a machine where nobody set or confirmed it, and `o2b brain secret run` or `brain_secrets` names it with an allowed command
- **THEN** nothing is started, the call fails and names `o2b brain secret confirm <name>`

#### Scenario: A secret set here

- **WHEN** `o2b brain secret set` or `o2b brain secret import` stores it on this machine
- **THEN** it is confirmed here and an allowed command runs

#### Scenario: The entry changes elsewhere

- **WHEN** the variable or the list of a confirmed secret changes on another machine and arrives with the vault
- **THEN** the secret is not confirmed until the owner confirms it again

#### Scenario: Only the value changes

- **WHEN** the value alone is replaced on another machine
- **THEN** the confirmation stands

### Requirement: The confirmation is the owner's and stays on this machine

`o2b brain secret confirm <name>` SHALL confirm one stored secret as it stands and print its variable and its allowed commands. It SHALL be refused where nothing shows that the owner makes the call. `o2b brain secret list` and `brain_secrets` SHALL say of each secret whether it is confirmed here. The record SHALL lie in the state folder of this machine, never in a vault or a brain store, and hold no value of a secret. Where that folder lies inside the vault, nothing SHALL be confirmed.

#### Scenario: The owner confirms

- **WHEN** the owner confirms a stored secret
- **THEN** its variable and its allowed commands are printed, characters that move or hide text written out, an allowed command runs from then on, and no file of the vault changes but its audit trail

#### Scenario: An agent confirms

- **WHEN** an agent runs the same call
- **THEN** it is refused and nothing is recorded

#### Scenario: The secret is removed

- **WHEN** a confirmed secret is removed on this machine and one of the same form arrives with the vault later
- **THEN** it is not confirmed

### Requirement: A store of this machine keeps working

Secrets that only this machine can have stored SHALL count as confirmed without a step. That is so where the secrets lie in the state folder of this machine and nothing there came from a vault. Everywhere else each secret SHALL need one confirmation after the update.

#### Scenario: A machine that began with the brain store

- **WHEN** a machine whose secrets never lay in a vault is updated
- **THEN** its stored secrets start their allowed commands as before

#### Scenario: Secrets in the vault

- **WHEN** a machine that keeps the secrets in its vault, or copied them from one, is updated
- **THEN** each secret needs one confirmation

### Requirement: A secret never takes a variable that steers a program

A secret SHALL NOT be stored, imported, confirmed or used under an environment variable that decides what a shell, a loader or a runtime loads or starts, whatever its case. The refusal SHALL name the variable. A secret stored under such a variable by an earlier version stays listed and can be removed, or stored again under another variable.

#### Scenario: Setting one

- **WHEN** a secret is set with the variable `NODE_OPTIONS`
- **THEN** the call fails, names the variable and stores nothing

#### Scenario: A bundle with one

- **WHEN** a bundle holds an entry whose variable is `LD_PRELOAD`
- **THEN** the import is refused as a whole and nothing is stored

#### Scenario: One that is stored already

- **WHEN** a stored secret names such a variable
- **THEN** it cannot be confirmed and starts nothing

### Requirement: Commands with a secret run at local reach only

`brain_secrets` with `run` SHALL be refused below local reach with one fixed sentence, before any secret is looked up.

#### Scenario: A call from below local reach

- **WHEN** a client below local reach calls `brain_secrets` with `run`
- **THEN** the call is refused and nothing is started or recorded
