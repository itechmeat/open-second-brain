# Spec Delta

## MODIFIED Requirements

### Requirement: The door exports what other code uses

The door SHALL export the opener `openClaims` and whole type statements, the inventory the requirement "The claims door holds the opener and the types" of the capability `claims-light-door` states. Every operation other code takes from the module SHALL be a member of exactly one group of the claims handle, the original binding under its own name. Names that only tests use SHALL stay private.

#### Scenario: Public inventory

- **WHEN** a consumer imports the door
- **THEN** its only value is `openClaims`, its type names equal the pinned inventory, and the members of the groups equal the pinned members of their files

#### Scenario: A test-only name

- **WHEN** a group is made to hold `__clearEntityIndexCache`
- **THEN** the door test fails
