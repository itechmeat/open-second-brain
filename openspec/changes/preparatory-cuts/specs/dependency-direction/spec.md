# Spec Delta

## ADDED Requirements

### Requirement: Page files are imported only by host and entry code

No file of the task board, the pulse board or the human view SHALL import a file of the task board's HTML page or of the pulse board's page service, by any kind of import edge or by a literal alternate loader. The page operations those modules use SHALL reach them as explicit inputs built by host or entry code.

#### Scenario: A board action opens the page

- **WHEN** the board command or the board tool runs an action that publishes or opens the HTML page
- **THEN** the action calls the page operations it was given, and its answer is the answer of the earlier tree

#### Scenario: The board imports a page file again

- **WHEN** a change adds an import of the opener to a board file that is no page file
- **THEN** the seam check fails and names the importing file and the page file

#### Scenario: A lazy load of the publisher in the view

- **WHEN** a view file loads the publisher of the board page by a literal `require()` or a dynamic import
- **THEN** the seam check fails, whatever the kind of the edge

#### Scenario: A pulse writer wakes the page

- **WHEN** a pulse command changes the board while the page service runs
- **THEN** the writer pokes the wake signal through a file of the board, and the page service is woken as before

#### Scenario: A session start

- **WHEN** an automatic view pass runs at a session start
- **THEN** it receives no board page step and loads no publisher

### Requirement: Page inputs keep the output byte-identical

The session block of the pulse board SHALL read the served address through a reader it is given, with the store it opens itself, and the vault page of the pulse board SHALL read the served address and the count of outdated servers through a page host it is given. Both outputs SHALL equal those of the earlier tree, byte for byte.

#### Scenario: No page service runs

- **WHEN** the session block is built and no served address is recorded
- **THEN** the block is the block of the earlier tree without an address, and no second store is opened

#### Scenario: The reader fails

- **WHEN** the reader of the served address throws
- **THEN** the session block is empty, as when the read failed in the earlier tree

#### Scenario: An outdated server

- **WHEN** the vault page is rendered while one recorded server is outdated and its process is gone
- **THEN** the page counts it as the earlier tree did, with the probes supplied by host code

### Requirement: Files that leave the migration import nothing above their destination

The two migration files planned for storage SHALL import only kernel and storage files and each other. The owner-only copy SHALL import no host file and SHALL receive owner protection as a required operation. No file of the store migration unit SHALL import the device configuration file, whose three operations SHALL reach the migration as a required input built by host code.

#### Scenario: The removal marker path

- **WHEN** the removal marker is read for a store
- **THEN** its path is the path the earlier tree computed

#### Scenario: A context without device operations

- **WHEN** a migration, an outcome write or a rollback is started with a context that lacks the device configuration operations
- **THEN** it is refused before any write

#### Scenario: A copy without owner protection

- **WHEN** the owner-only copy is called without the protection operation
- **THEN** it fails before any byte is copied and never falls back to an unprotected copy

#### Scenario: The marker imports the rules file again

- **WHEN** a change restores the import of the legacy archive file of the rules in the removal marker file
- **THEN** the seam check fails and names both files

### Requirement: Preparatory cuts keep behaviour

The cuts SHALL leave unchanged the command, tool and plugin surfaces, the golden store scenario, the upgrades from every released version, the recorded reports of the migration commands with their shard and tree digests, the bytes of the board page and of the vault pages, and the model, traces and fault patches of the pulse protocol. They SHALL relocate no file and end no source file.

#### Scenario: A rollback after the cut

- **WHEN** a rollback runs on a released-store fixture
- **THEN** its report and the digests of the restored tree equal the recorded ones

#### Scenario: The pulse protocol

- **WHEN** the model checks of the pulse protocol run on the head
- **THEN** every check has its expected word and the protocol folder is byte for byte that of the base

#### Scenario: A file moved in the cut

- **WHEN** the pull request of the cuts renames a source file
- **THEN** its acceptance fails, since a relocation and a behaviour-preserving cut never share a pull request

### Requirement: The cut files can be relocated without a forbidden import

With the cuts in place, a direct relocation of the twenty-two files to their planned roots SHALL turn no existing import against the planned order, add no member to a module cycle and leave every load set equal.

#### Scenario: The trial move on the head

- **WHEN** the twenty-two files are relocated in a disposable copy and each tree is read with its own catalogue
- **THEN** the comparison of directions reports no finding and the load sets are equal

#### Scenario: The trial move on the base

- **WHEN** the same relocation is made on the tree before the cuts
- **THEN** the comparison of directions reports the imports the cuts remove and exits 1
