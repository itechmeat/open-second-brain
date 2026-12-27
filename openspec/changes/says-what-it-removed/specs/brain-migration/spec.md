# Spec Delta

## MODIFIED Requirements

### Requirement: Machine-data removal from the vault
After the legacy tree leaves the vault, the vault SHALL contain no Open Second Brain machine data outside the reserved store folder; beside it only the human view, if targeted there, SHALL remain. What the legacy tree holds SHALL be archived to device-local state, except what can be built again (the search index, caches, generated pages), which SHALL be deleted. The archive SHALL never be deleted automatically. The command's report SHALL give the number and the total size of what was deleted and name the largest with their sizes, and with `--json` every one. The automatic removal SHALL keep the number and the total size in its record, and its one line at a session start SHALL say both beside the archive.

#### Scenario: Archived, not deleted
- **WHEN** the legacy tree leaves the vault
- **THEN** a dated copy of everything that cannot be built again exists in device-local state, and when the command removed the tree, its `--json` report names each deleted file or folder with its size

#### Scenario: The automatic removal deleted a cache
- **WHEN** the automatic removal moved the tree and deleted files that can be built again
- **THEN** the one line of the next session start names the archive and says how many files and folders were deleted and their total size

#### Scenario: Nothing to say about deleted files
- **WHEN** the record of a finished removal has no such numbers, as one of release 2.7.0, or says that none was deleted
- **THEN** the line names the archive and says nothing about deleted files
