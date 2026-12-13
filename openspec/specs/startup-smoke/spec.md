# startup-smoke Specification

## Purpose

The proof, run with the test suite on every pull request, that every source module of Open Second Brain loads in a fresh process without failing and that the command and tool registries assemble.

## Requirements

### Requirement: Every source module is loaded in a fresh process

A test in the suite SHALL start one fresh process that loads the entry module of the command line first and then every file under `src/` whose name ends in `.ts`, declaration files and a short exclusion list apart, and SHALL fail when the loading of any of them throws. The failure SHALL name each failing module and the first line of its error, and loading SHALL never stop at a failure.

#### Scenario: A top-level statement throws

- **WHEN** a module under `src/` throws while it is being loaded
- **THEN** the test fails and its message names that module and the error

#### Scenario: Several modules fail

- **WHEN** the first and the last module in load order fail and other modules lie between them
- **THEN** both are named in load order and the modules between them are loaded

#### Scenario: The entry comes first

- **WHEN** a module sorts before the entry module by name
- **THEN** the entry module is still loaded before it

### Requirement: Command modules and tool modules are covered by enumeration

The modules SHALL be listed from the file system at run time, directories whose name starts with a dot included. The fresh process SHALL report the number of load attempts it made and a digest of the attempted paths in order, and the test SHALL compare both with an inventory it takes independently, and SHALL prove that every file under `src/cli` and under `src/mcp` that is not excluded is in that inventory.

#### Scenario: A new command module

- **WHEN** a file is added under `src/cli` or `src/mcp`
- **THEN** it is loaded by the next run with no change to the test

#### Scenario: A relocated file

- **WHEN** a source file is moved to another directory under `src/`
- **THEN** it is loaded from its new path with no change to the test

#### Scenario: The loading loop skips files

- **WHEN** the fresh process attempts fewer modules than the inventory holds, or attempts them in another order
- **THEN** the test fails, because the count or the digest differs

### Requirement: A module that ends the process or prints while loading is detected

The test SHALL accept the standard output of the fresh process only when it is exactly one complete report line, and SHALL fail on any other byte: another line, an empty line, a second report line, a report that does not parse or output without a final line end. It SHALL fail when the process ends before it has reported, naming the module that was being loaded whenever the process could still say so.

#### Scenario: A module calls exit

- **WHEN** a module ends the process while it is being loaded, with any exit code
- **THEN** the test fails and names that module

#### Scenario: A module prints at load

- **WHEN** a module writes a line to standard output while it is being loaded, an empty line included
- **THEN** the test fails and shows that output

#### Scenario: The process hangs

- **WHEN** the fresh process does not end within its own timeout, which is shorter than the timeout of the test
- **THEN** the test fails and states the timeout, and names no module

### Requirement: The registries assemble in the same process

After the modules, the fresh process SHALL build the tool table of every tool scope and the command manifest, each step guarded on its own, and the test SHALL fail when a build throws, when a scope has no tool, when a tool has no handler function or when the manifest has no command. A failure of one step SHALL be reported beside the module failures and beside the results of the other steps, never in place of them.

#### Scenario: One scope throws and a later one builds

- **WHEN** building the tool table of one scope throws and the next scope builds
- **THEN** the failure of the first is reported with its scope, and the count of the second is reported as built

#### Scenario: A registry module itself fails to load

- **WHEN** a module the registries are built from throws while loading
- **THEN** the report still arrives and names that module, every other failing module and the registry that could not be built

### Requirement: Exclusions are few, typed and verified

A module SHALL be excluded from loading only by an entry of a list in the test's own files, with a written reason and one of two kinds: a file on an explicit list of approved paths that runs a program when loaded, or a file that imports a named package this repository does not install. The check SHALL require positive evidence for the kind, SHALL compare paths by exact string, and SHALL match the import of exactly the named package or one of its subpaths.

#### Scenario: An excluded file is removed

- **WHEN** a file named by an exclusion no longer exists
- **THEN** the test fails until the exclusion is removed

#### Scenario: A key that differs by letter case

- **WHEN** an exclusion key differs from the path of its file only by letter case
- **THEN** the check reports it on every platform, also where the file system ignores letter case

#### Scenario: An ordinary module is excluded as an entry file

- **WHEN** an exclusion of the first kind names a path that is not on the approved list, or a file without the evidence that it runs a program
- **THEN** the check reports it

#### Scenario: A package with a similar name

- **WHEN** an exclusion of the second kind names a package and its file imports only another package whose name starts with the same letters
- **THEN** the check reports it

### Requirement: The child never runs on the real tree with an unproven exclusion list

The test SHALL verify the exclusion list against an independent, case-exact inventory of the tree before it starts the fresh process on the real tree, and SHALL not start it when the list has a problem. Invalid exclusion lists SHALL be exercised only through the pure check with synthetic inputs.

#### Scenario: The exclusion of the bootstrap entry is broken

- **WHEN** the exclusion that keeps the bootstrap entry file from being loaded is missing or misspelled
- **THEN** the test fails without starting the fresh process, so the product is not run

### Requirement: The test proves that it can fail

The test SHALL run the same program on small trees it writes to a temporary directory and SHALL show that modules that throw, a module that prints, a module that ends the process and each way a registry can fail are detected. It SHALL exercise the exclusion check and the output parser with synthetic inputs. None of these proofs SHALL edit a tracked file or create a file under `src/`.

#### Scenario: The fixture with throwing modules

- **WHEN** the program runs on a tree in which the entry module and the last module in load order throw and a module between them prints
- **THEN** it reports exactly those two modules as failed, in order, the printed output is detected, and it exits with code 1

### Requirement: The proof is cheap

The proof on the real tree SHALL use one process start and the whole test file four, and the file SHALL run within three seconds on Linux. The fresh process SHALL run in the sandbox environment of the test process and SHALL read or write no real user state.

#### Scenario: A slow platform

- **WHEN** the new test file takes more than five seconds on the Windows shards
- **THEN** the pull request that adds it folds that run into the Windows timing file

### Requirement: The proof is the same on every platform

Paths SHALL use forward slashes and be compared by exact string on every platform, modules SHALL be loaded by file URL, and the output of the fresh process SHALL be read the same whether its line ends with a line feed or with a carriage return and a line feed.

#### Scenario: The Windows shards

- **WHEN** the suite runs on Windows, where a directory scan returns backslashes and the file system ignores letter case
- **THEN** the same modules are listed in the same order as on Linux and the test passes
