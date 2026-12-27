# Spec Delta

## MODIFIED Requirements

### Requirement: Relocation and re-export shims

The document SHALL state that a relocation and a behaviour change never share a pull request, without exception, and list the edits a relocation pull request may hold. It SHALL define direct relocation as the procedure: one mapping, every importer rewritten to the final path in the same pull request, no file at an old path, no shim. It SHALL confine the shim procedure to existing shims and a stated exception, keeping the form of a shim, its exemptions and its three steps.

#### Scenario: Moving a file

- **WHEN** a contributor relocates a file by the document alone
- **THEN** every importer of the old path is rewritten to the final path in the same pull request, nothing remains at the old path, and the document names the references that are not imports and must change with it

#### Scenario: A moved file that names a path

- **WHEN** a moved file names, by its whole path, a file that the same relocation moves
- **THEN** the document lets that reference follow the mapping like any reference that is not an import, beside the file's own relative specifiers, and permits no other change in the file

#### Scenario: A file that reads resources beside it

- **WHEN** a contributor wants to relocate a file that reads files next to its own location
- **THEN** the document says that it moves by direct relocation with those files, byte for byte, in the same pull request

#### Scenario: Moving and rewriting together

- **WHEN** a contributor asks whether the move and the rewrite of the importers may be separate pull requests
- **THEN** the document answers that a direct relocation holds both, lets the rewrite change only the specifiers and path references of the importers, and sets no limit on the number of files

#### Scenario: A claim into a declared module

- **WHEN** a relocation would move a file that files outside a declared module import into that module
- **THEN** the document forbids it as a direct relocation, requires the claim before the declaration or after those imports are gone, and permits the shim procedure only as an exception stated in the pull request with the condition under which it ends

#### Scenario: A moved file that another declaration excepts

- **WHEN** a relocation moves a file that an entry of another declaration names, and the move changes the form of that entry's condition
- **THEN** the document requires the relocation to rewrite that condition in the same pull request

#### Scenario: A file moves twice

- **WHEN** a plan names for a file a place that a later plan would leave again
- **THEN** the document's rule that a plan names the final place of a file makes the first plan wrong, not the second one necessary

#### Scenario: A shim of a change that was already open

- **WHEN** a change that was open on the date of the revision and names its shim in its design merges after the revision
- **THEN** the document counts that shim under the shim procedure and not as a breach

#### Scenario: A registry ordered by path

- **WHEN** a relocation re-keys a table whose lines are ordered by path
- **THEN** the document permits the re-sort, requires an equal population, and gives a file that enters a unit with an inventory of its files its row there

#### Scenario: A shim that exists

- **WHEN** a shim created under the earlier revision still has importers
- **THEN** the document keeps the rewrite and the removal of that shim under the three steps, with the removal in a pull request other than the one that created it

## ADDED Requirements

### Requirement: A tolerance follows only its mapped file

The document SHALL state that a direct relocation adds no entry to the baseline, that an entry follows a moved file or a moved target only to the path the plan maps it to, and that the flat-root entry of a file that moved away ends.

#### Scenario: A new breach beside a departed file

- **WHEN** a relocation removes a file with a recorded breach and the same pull request holds a breach of the same rule at a path the plan does not map that file to
- **THEN** the document counts the second breach as new and forbids it

#### Scenario: A flat-root file leaves

- **WHEN** a file recorded as lying in a flat root moves into a unit
- **THEN** its entry ends with the move, since no shim lies at the old path

### Requirement: A relocation leaves every load set equal

The document SHALL state that a relocation is compared by equality: with the plan applied to the earlier tree every load point has the same set of files, no load point is added or removed, and no accepted load is stated.

#### Scenario: A load set grows in a relocation

- **WHEN** a relocation pull request adds a file to the load set of an existing load point
- **THEN** the document calls it a defect of the move, whatever the file is, and gives no way to accept it

### Requirement: References that are not imports cover every loading form

The document SHALL list, among the references a relocation updates, the literal specifiers of the alternate loading forms, packaged resources and the files that list them, censuses that locate files by a directory or a prefix, paths assembled from segments, verification patches and mapping pages, and workflow files.

#### Scenario: A lazy load by another form

- **WHEN** a recorded `require()` call names a moved file by a literal specifier
- **THEN** the document requires the specifier to be rewritten where the call stands, with no new loading form and no change of the moment the file is loaded

#### Scenario: A census that walks a directory

- **WHEN** a census finds its files by a directory that a relocation empties
- **THEN** the document requires the census to cover the same population at the new paths, not a changed count
