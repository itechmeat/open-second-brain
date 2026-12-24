# boundaries-gate Specification

## Purpose

The baseline of tolerated breaches that rule B1 of `docs/module-conventions.md` describes for the source tree of Open Second Brain, the gate that fails on a breach the baseline does not record and on a baseline that is stale or has grown, and the update that only removes entries.

## Requirements

### Requirement: The baseline is tracked data, one file per unit

Each L3 unit with entries SHALL have one sorted `boundaries/baseline/<unit>.jsonl` file, one entry per identity in the three defined shapes. The gate SHALL derive the exact path from the file or, for an outside importer, its source target, even after deletion. Empty files and unitless entries SHALL be malformed. Recording moments SHALL appear once each in sorted order in `boundaries/recorded.txt`.

#### Scenario: A test target and its entire unit disappear

- **WHEN** a test no longer imports a deleted target and its correctly filed entry remains
- **THEN** the gate reports the stale entry and the update removes it without looking up the target in the live graph

#### Scenario: A unit cannot be derived

- **WHEN** a stored entry names `src/x.ts` as its file or an outside importer has no source target
- **THEN** the gate reports the entry as malformed

#### Scenario: A defective recording file

- **WHEN** the recording file has duplicate, unsorted, blank or unknown lines or lacks its final line feed
- **THEN** the gate fails with a malformed finding

#### Scenario: Where an entry lies

- **WHEN** a file under `src/core/brain/doctor/` holds a tolerated breach
- **THEN** its entry is one line of `boundaries/baseline/core/brain/doctor.jsonl`

#### Scenario: The last entry of a unit is removed

- **WHEN** the update removes the only entry of a unit
- **THEN** the file of that unit no longer exists

#### Scenario: A file that is not in the written form

- **WHEN** a baseline file holds its lines out of order, a repeated identity, an entry of another unit, an unreadable line or no final line feed
- **THEN** the gate fails and names the file

### Requirement: A breach without an entry fails the gate

The gate, `bun run boundaries:check`, SHALL fail with exit code 1 and name the rule, the file and the target of every breach of rules Y2, L1, L4, L5, D2, C2 and C3 that has no entry of its identity, and of every count breach that exceeds the count its entry records. It SHALL fail when the import graph holds an extraction error. It SHALL exit with code 0 only when it has no finding, and with code 2 for arguments it does not understand.

#### Scenario: A misplaced test or declaration

- **WHEN** a change adds a `*.test.ts` file under `src/` or places a `module.json` below a unit root or in a flat root
- **THEN** the gate fails with `new L5` for the path

#### Scenario: A new file in a flat root

- **WHEN** a change adds a file directly in `src/core` or directly in `src/core/brain`
- **THEN** the gate fails with a finding of rule L4 that names the file

#### Scenario: One more use in a file that already has some

- **WHEN** a file whose entry records two uses of process state gains a third
- **THEN** the gate fails with a finding of rule C2 that names the file

#### Scenario: A new import against the directions

- **WHEN** a new non-forwarding edge with an undeclared endpoint goes from core to an entry unit or between distinct entry units
- **THEN** the gate fails with a finding of rule Y2 that names the edge

#### Scenario: A tree in line with its baseline

- **WHEN** the baseline matches all breaches exactly and there are no other findings
- **THEN** the gate prints `boundaries: ok` and exits with code 0

### Requirement: A stale entry fails the gate

The gate SHALL fail on every entry that has no breach of its identity and on every entry that records a count larger than the breach, so that the baseline is never larger than the tree needs.

#### Scenario: A breach is removed and the baseline is not updated

- **WHEN** a change removes a tolerated import and leaves its entry
- **THEN** the gate fails and names the entry as stale

#### Scenario: A count falls

- **WHEN** a file loses one of two counted uses and its entry still records two
- **THEN** the gate fails until the entry records one

### Requirement: The update only removes

`bun run boundaries:update` SHALL rewrite the baseline so that it holds the entries that still have their breach, with counts lowered to the breach, and SHALL transfer eligible successor entries with a base. For the seven rules it SHALL create a fresh tolerance only for a rule that has no line in `boundaries/recorded.txt`, adding that line. Two runs in a row SHALL leave the same bytes.

#### Scenario: The first baseline

- **WHEN** the update runs on a tree that has no `boundaries/` directory
- **THEN** every breach of the seven rules is recorded and `boundaries/recorded.txt` holds one line per rule

#### Scenario: A new breach after the first recording

- **WHEN** the update runs on a tree that holds a breach without an entry or eligible predecessor, of a rule that has its line
- **THEN** no entry is added and the gate still fails

### Requirement: The update refuses what it cannot read

The update SHALL write nothing and exit with code 1 when a file under `boundaries/` holds a line it cannot read, the catalogue is invalid or missing, or the graph holds an extraction error, and SHALL repair lines that are out of order, repeated or filed under another unit.

#### Scenario: Incomplete graph

- **WHEN** a relative import is unresolved or leaves the repository, or a file lies directly under `src/`
- **THEN** check and update both exit 1 with an error and the update leaves every file unchanged

#### Scenario: A conflict marker

- **WHEN** a baseline file holds a conflict marker of git
- **THEN** the update writes nothing and exits with code 1

#### Scenario: A resolved conflict

- **WHEN** the marker lines are deleted and the entry lines of both sides are kept, in any order and with repeats
- **THEN** the update writes the sorted file with each identity once

### Requirement: The baseline never grows against a base

With `--base <git ref>` the gate SHALL fail on every entry of an already recorded rule without the same identity or an eligible predecessor in the base, on every count above its base limit, and on every `rule` line of the base that the tree lacks, when the base has `boundaries/recorded.txt`. Without that file nothing is grown. A ref that cannot be resolved SHALL be a usage error with exit code 2, never a run without a base.

#### Scenario: An entry added by hand

- **WHEN** a change adds a breach and writes a matching entry into a baseline file
- **THEN** the gate with the base fails and names the entry as grown

#### Scenario: A second first recording

- **WHEN** a change deletes `boundaries/` and runs the update on a tree that gained a breach
- **THEN** the gate with the base fails for the entry the base did not hold

#### Scenario: The pull request that makes the first baseline

- **WHEN** the base holds no `boundaries/recorded.txt`
- **THEN** the gate with the base accepts the baseline of the tree

#### Scenario: An unknown ref

- **WHEN** the gate is started with a base that git cannot resolve
- **THEN** it prints one line on stderr and exits with code 2

### Requirement: An entry follows a moved file

With a base, check and update SHALL match vanished and new breaches one-to-one by rule and shape. Paths SHALL stay equal or follow a deletion to a new path, a validated shim or a permitted door rewrite. External targets and L4 paths SHALL stay fixed. Both commands SHALL prioritise exact shim pairs, pair remaining counts largest first with code unit ties and base caps, and use deterministic maximum bipartite matching for edges.

#### Scenario: Two moves reverse path order

- **WHEN** files with counts one and five move together and the larger count sorts first at its new path
- **THEN** both entries follow with their counts intact and an increase to six fails

#### Scenario: A split tries to reuse one entry

- **WHEN** two new breaches have only one eligible predecessor
- **THEN** the update transfers at most one tolerance and the gate fails

#### Scenario: A file is moved

- **WHEN** a file with continuing breaches other than L4 is moved to a path that did not exist in the base and the update runs with the base
- **THEN** its entries are at the new path and the gate with the base passes

#### Scenario: A new file beside the old one

- **WHEN** a new file holds a breach of the kind an existing file has an entry for, and the existing file remains an ordinary file
- **THEN** the gate with the base fails for the new file

### Requirement: Host code is decided by the module catalogue

For C2 and C3 under `src/core`, all forms SHALL use valid declared layers first. Otherwise host paths SHALL include each host row's `src/<module.name>/` and `src/<unit>/` prefixes and flat-root files first matched by host rows. `docs/module-catalogue.json` SHALL have a `modules` array of objects with nonempty string `name`, valid `layer`, numeric `tier` 0, 1 or 2 and arrays of nonempty strings for `units`, `groups` and `allow`.

#### Scenario: A planned host root with no feeding units

- **WHEN** a host row with empty `units` receives files under its own planned root before declaration
- **THEN** those files produce no C2 or C3 records

#### Scenario: An invalid catalogue row

- **WHEN** a required catalogue field is missing or invalid
- **THEN** check, update and report exit 1, the update writes nothing and the report prints no report

#### Scenario: A unit of a host module

- **WHEN** a file of a unit that the catalogue feeds to a host module reads `process.env`
- **THEN** no C2 breach exists for it

#### Scenario: Host code becomes portable

- **WHEN** the catalogue is changed so that a unit with uses of process state is no longer covered by any host row
- **THEN** the gate fails with new C2 findings, and the update records none of them

#### Scenario: A flat-root file claimed first by a portable module

- **WHEN** a flat-root file matches a group of a portable module and, later in the order, a group of a host module
- **THEN** the file is not host code

### Requirement: The gate runs in CI and before a commit

The `validate-static` job of `.github/workflows/ci.yml` SHALL run the gate with the first parent of the checked-out commit as the base, and `.githooks/pre-commit` SHALL run it with `HEAD` as the base. The gate SHALL finish within ten seconds on Linux on the repository.

#### Scenario: A pull request adds a breach

- **WHEN** a pull request adds a breach of an enforced rule
- **THEN** the check `validate` fails and the log names the rule and the file

### Requirement: The report states the progress of the baseline

The report form SHALL state the number of host paths, the number of recorded rules, the number of baseline files and the number of entries per enforced rule and in total, under a higher schema number. It SHALL stay no gate: a breach, a stale entry or a grown baseline SHALL never change its exit code.

#### Scenario: A tree without a baseline

- **WHEN** the report runs on a tree with no `boundaries/` directory
- **THEN** every number of the `baseline` key is zero and the exit code is 0

#### Scenario: A breach is removed

- **WHEN** a breach and its entry are removed
- **THEN** the total of the `baseline` key falls by one

### Requirement: The same result on every platform

Every path in a finding and in a file under `boundaries/` SHALL use forward slashes, names SHALL be compared by exact string also where the file system ignores letter case, and files SHALL be written with line feeds and read by normalising CRLF to LF before byte comparison. Bare carriage returns SHALL be malformed.

#### Scenario: A baseline file in another letter case

- **WHEN** a baseline file is named like its unit apart from letter case
- **THEN** the gate reports it as malformed on every platform

#### Scenario: A checkout with carriage returns

- **WHEN** the files under `boundaries/` are read with a carriage return before each line feed
- **THEN** the gate gives the same findings as without them

### Requirement: The lists of the callers are tracked data

The gate SHALL read the files under `boundaries/callers/` from the tree, from the index with `--staged` and from the base, with the rules for line endings and malformed lines that hold for the baseline. A file there that no capability defines SHALL be a finding. The line `callers flat-roots` SHALL never leave `boundaries/recorded.txt` once a base holds it.

#### Scenario: An unknown list

- **WHEN** `boundaries/callers/` holds a file named after a directory that is no caller
- **THEN** the gate fails and names the file

#### Scenario: A second first recording

- **WHEN** a change deletes the lists and their line and runs the update on a tree with a new target
- **THEN** the gate with the base fails

### Requirement: The gate reads base sources only to judge a successor

The gate SHALL read source texts of the base only when a line of a caller or an entry a declaration records would otherwise be refused, and only the files that can give the origin. A text that cannot be read or parsed SHALL give a finding and never an acceptance.

#### Scenario: A change without a new target

- **WHEN** a change adds no line and no entry for a caller
- **THEN** the gate reads no source text of the base

#### Scenario: An unreadable origin

- **WHEN** the base text of the only possible origin cannot be parsed
- **THEN** the gate fails and names that file

### Requirement: The lists are boundary metadata

The line `callers units` SHALL never leave `boundaries/recorded.txt` once a base holds it. The selection of tests SHALL treat the files the gate defines under `boundaries/callers/` as boundary metadata, by exact path.

#### Scenario: A shrunk list

- **WHEN** a change removes one line of a list together with the import
- **THEN** the selection of tests does not run everything because of the list
