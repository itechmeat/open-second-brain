# confirmed-secrets Specification

## Purpose

A vault can bring stored secrets, with the commands they may start, to a machine whose owner never saw them. This specification says when a stored secret starts a command on a machine, who confirms it there, where that is recorded, and which variables no secret takes.

## Requirements

### Requirement: What a secret may start is confirmed on each machine

A stored secret SHALL start a command only where its variable, its list of allowed commands and its stored value, as they stand, were set or confirmed on this machine. Any other SHALL start nothing: the call is refused before the key is read, the refusal is recorded, and it names the calls that show and confirm the secret, with the vault where it is not the configured one. Listing a secret and reading its value for a setting of this machine SHALL need no confirmation.

#### Scenario: A secret that came with a vault

- **WHEN** a vault with a stored secret is used on a machine where nobody set or confirmed it, and `o2b brain secret run` or `brain_secrets` names it with an allowed command
- **THEN** nothing is started, the call fails and names `o2b brain secret confirm <name>`

#### Scenario: A secret set here

- **WHEN** `o2b brain secret set` stores it on this machine
- **THEN** it is confirmed here and an allowed command runs

#### Scenario: The entry changes elsewhere

- **WHEN** the variable or the list of a confirmed secret changes on another machine and arrives with the vault
- **THEN** the secret is not confirmed until the owner confirms it again

#### Scenario: Only the value changes

- **WHEN** the value alone is replaced on another machine and arrives with the vault
- **THEN** the secret is not confirmed until the owner confirms it again

#### Scenario: Another vault than the configured one

- **WHEN** the refused call works on a vault this machine's configuration does not name, at the command line or through the tool
- **THEN** both calls the refusal names carry `--vault` with that vault

### Requirement: An import confirms only as the owner's call

`o2b brain secret import` SHALL confirm what it stores only where it is shown to be the owner's call, as for `confirm`, and SHALL print the name, the variable and the allowed commands of each entry it stored. Any other import SHALL leave its entries unconfirmed, on a machine that needs no confirmation otherwise too, and say so with the call that confirms one.

#### Scenario: The owner imports

- **WHEN** the owner imports a bundle
- **THEN** each entry is confirmed and printed, and its allowed commands run

#### Scenario: An agent imports

- **WHEN** an agent imports a bundle
- **THEN** the entries are stored, none is confirmed and none starts a command
- **AND** the secrets that were confirmed before and are not in the bundle stay so

### Requirement: The confirmation is the owner's and stays on this machine

`o2b brain secret confirm <name>` SHALL confirm one stored secret as it stands and print its variable and its allowed commands. It SHALL be refused where nothing shows that the owner makes the call. `o2b brain secret list` and `brain_secrets` SHALL say of each secret whether it is confirmed here. The record SHALL lie in the state folder of this machine, never in a vault or a brain store, and hold no value of a secret. Where that folder lies inside either, nothing SHALL be confirmed.

#### Scenario: The owner confirms

- **WHEN** the owner confirms a stored secret
- **THEN** its variable and its allowed commands are printed, characters that move or hide text written out, an allowed command runs from then on, and no file of the vault changes but its audit trail

#### Scenario: An agent confirms

- **WHEN** an agent runs the same call
- **THEN** it is refused and nothing is recorded

#### Scenario: The state folder lies in the vault

- **WHEN** a secret is set while the state folder of this machine lies inside the vault
- **THEN** it is stored, and the call says that no command can be started with it and what to move

#### Scenario: The secret is removed

- **WHEN** a confirmed secret is removed on this machine and one of the same form arrives with the vault later
- **THEN** it is not confirmed

### Requirement: A store of this machine keeps working

Secrets that only this machine can have stored SHALL count as confirmed without a step. That is so where the secrets lie in the state folder of this machine, nothing there came from a vault and no import was left unconfirmed there. Everywhere else each secret SHALL need one confirmation after the update.

#### Scenario: A machine that began with the brain store

- **WHEN** a machine that began with the brain store and never took state over from a vault is updated
- **THEN** its stored secrets start their allowed commands as before

#### Scenario: Secrets in the vault

- **WHEN** a machine that keeps the secrets in its vault, or copied anything of its state from one, is updated
- **THEN** each secret needs one confirmation, also after the vault dropped its folder

### Requirement: A secret never takes a variable that steers a program

A secret SHALL NOT be stored, imported, confirmed or used under an environment variable that decides what a shell, a loader or a runtime loads or starts, whatever its case. The refusal SHALL name the variable and, outside `set`, the call that stores the secret under another one. A name of such a family that ends as a credential does (`_TOKEN`, `_PASSWORD`, `_KEY`, `_SECRET`) SHALL be taken.

#### Scenario: Setting one

- **WHEN** a secret is set with the variable `NODE_OPTIONS`
- **THEN** the call fails, names the variable and stores nothing

#### Scenario: A bundle with one

- **WHEN** a bundle holds an entry whose variable is `LD_PRELOAD` beside others
- **THEN** the others are stored, the entry is named as not stored, and the call exits 1

#### Scenario: A credential in a family of names

- **WHEN** a secret is set with the variable `NPM_CONFIG_TOKEN`
- **THEN** it is stored

#### Scenario: One that is stored already

- **WHEN** a stored secret names such a variable
- **THEN** it cannot be confirmed and starts nothing
- **AND** it stays listed and can be removed

### Requirement: Commands with a secret run at local reach only

`brain_secrets` with `run` SHALL be refused below local reach with one fixed sentence, before any secret is looked up.

#### Scenario: A call from below local reach

- **WHEN** a client below local reach calls `brain_secrets` with `run`
- **THEN** the call is refused and nothing is started or recorded
