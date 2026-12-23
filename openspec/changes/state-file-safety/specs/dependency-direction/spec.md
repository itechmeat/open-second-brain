# Spec Delta

## MODIFIED Requirements

### Requirement: Files that leave the migration import nothing above their destination

The two migration files planned for storage SHALL import only kernel and storage files and each other. The owner-only copy SHALL import no host file and SHALL receive owner protection as a required operation. The device configuration file SHALL keep its three importers in the migration unit and SHALL have no importer outside it; moving it to the host row adds no direction proposal, and the three imports from the domain row are removed before the store migration module is declared.

#### Scenario: The removal marker path

- **WHEN** the removal marker is read for a store
- **THEN** the writer in storage and the reader in the rules compute the same path, one per vault
- **AND** the single file of earlier releases is read for the vault it names

#### Scenario: A copy without owner protection

- **WHEN** the owner-only copy is called without the protection operation
- **THEN** it fails before any byte is copied and never falls back to an unprotected copy

#### Scenario: The marker imports the rules file again

- **WHEN** a change restores the import of the legacy archive file of the rules in the removal marker file
- **THEN** the seam check fails and names both files
