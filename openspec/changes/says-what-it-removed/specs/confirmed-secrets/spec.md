# Spec Delta

## ADDED Requirements

### Requirement: No secret counts as confirmed before it is

At no moment, also after a stop between two writes, SHALL a stored secret that nobody set or confirmed on this machine count as confirmed. A call that fails to store a secret SHALL leave the stored one with the confirmation it had. After a stop, and where the former confirmation cannot be written back either, the secret can need a confirmation again, and the refusal SHALL name the call that gives it. A list SHALL NOT show a secret as confirmed that an import without the owner stores while the list is read.

#### Scenario: The store cannot be written

- **WHEN** the owner sets or imports a secret that is stored and confirmed already, and the store cannot be written
- **THEN** the call fails, and the stored secret stays confirmed and starts its allowed commands

#### Scenario: The secret was not confirmed before

- **WHEN** the same call fails for a stored secret that was not confirmed, or for a new name
- **THEN** nothing of that name is confirmed

#### Scenario: A stop between the two writes

- **WHEN** the call is stopped after the confirmation was recorded and before the secret was stored, and the stored secret counts only by its recorded confirmation
- **THEN** the stored secret starts nothing, and the refusal names `o2b brain secret confirm <name>`

#### Scenario: An import while the secrets are listed

- **WHEN** an agent imports a secret while `o2b brain secret list` reads
- **THEN** the list does not show that secret as confirmed
