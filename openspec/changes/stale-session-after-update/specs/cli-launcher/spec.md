# cli-launcher Specification Delta

## Purpose

Keeps the `o2b`, `o2b-hook` and `vault-log` commands on PATH of a plugin-cache install on the version that the installed code itself last named, through a launcher outside every plugin cache that only follows one pointer file, so that no session of an older version moves them.

## ADDED Requirements

### Requirement: The entries of a plugin-cache install lead to a launcher that follows one pointer

For a plugin-cache install, `~/.local/bin/o2b`, `o2b-hook` and `vault-log` (the `.cmd` files of that folder on Windows) SHALL lead to a launcher of the same name in `open-second-brain/launcher` of the user data folder, under no plugin cache and in no folder named `scripts`. The launcher SHALL run `scripts/<name>` of the root its `pointer` file names, with arguments, standard streams and exit code unchanged, and SHALL read no record, compare no times and scan no folder.

#### Scenario: The pointer decides
- **WHEN** the pointer names the version folder `2.3.1` and `o2b --version` runs through `~/.local/bin/o2b`
- **THEN** it prints `2.3.1`

#### Scenario: A tool server through the launcher
- **WHEN** an adapter host starts `o2b mcp` through the launcher
- **THEN** the server reads the launcher's standard input, answers on its standard output, and the launcher exits with the server's code

#### Scenario: An update before any session of the new version
- **WHEN** the host installed `2.3.2` while the pointer names `2.3.1`, whose folder is still in place, and no session of `2.3.2` has started
- **THEN** the commands on PATH run `2.3.1` until the pointer is moved

#### Scenario: The place of the launcher
- **WHEN** the launcher folder is resolved under any home and data folder setting
- **THEN** no segment pair of its path is `plugins/cache` and the folder holding the launcher scripts is not named `scripts`

### Requirement: A pointer whose target is gone stops with a plain message

When the pointer is missing, or names a root without `scripts/<name>`, `o2b` and `vault-log` SHALL print one line on standard error naming the pointer's root and saying to start a session of the installed version or run its `scripts/o2b install-cli`, and exit 127 (9009 on Windows); `o2b-hook` SHALL print the same line and exit 0. The launcher SHALL never choose another folder by itself.

#### Scenario: The host removed the pointed folder
- **WHEN** the pointer names the folder `2.3.1`, which the host removed, while `2.3.2` is installed
- **THEN** `o2b --version` prints the line and exits 127, and does not run `2.3.2`

#### Scenario: A hook through the launcher
- **WHEN** `o2b-hook active-inject` runs through the launcher with a missing pointer
- **THEN** it exits 0 with the line on standard error

### Requirement: When a session start moves the pointer

A session start of plugin-cache code SHALL set the pointer to its own folder only when (a) the pointer is missing; (b) the record is usable and the entry that applies to the pointer names that folder; or (c) the record is not usable, the pointer's root is gone, and the version its path names is readable and not newer than the running version. In every other case it SHALL leave the pointer, a dead pointer included while the record is usable but holds no entry that applies to the pointer.

#### Scenario: The first session of a new version
- **WHEN** the record's `user` entry names `2.3.2` and a session of `2.3.2` starts while the pointer names `2.3.1`
- **THEN** the pointer names `2.3.2`

#### Scenario: A session of the earlier version resumes
- **WHEN** a session whose code is `2.3.1` resumes after the record moved to `2.3.2`
- **THEN** the pointer is left as it is

#### Scenario: A rollback
- **WHEN** the record's `user` entry moves back to `2.3.1` and a session of `2.3.1` starts while the pointer names `2.3.2`
- **THEN** the pointer names `2.3.1`

#### Scenario: No pointer yet
- **WHEN** no pointer exists and a session of `2.3.1` starts
- **THEN** the pointer names `2.3.1`

#### Scenario: A record being rewritten, a working pointer
- **WHEN** the record does not parse and the pointer names a root that holds `scripts/o2b`
- **THEN** the pointer is left as it is

#### Scenario: A record being rewritten, a dead pointer, a newer session
- **WHEN** the record does not parse, the pointer names the removed folder `2.3.1` and a session of `2.3.2` starts
- **THEN** the pointer names `2.3.2`

#### Scenario: A record being rewritten, a dead pointer, an older session
- **WHEN** the record does not parse, the pointer names the removed folder `2.3.2` and a session of `2.3.1` resumes
- **THEN** nothing changes

#### Scenario: A dead pointer whose version cannot be read
- **WHEN** the record does not parse and the pointer names a removed folder whose name is not a version
- **THEN** a session start leaves the pointer

#### Scenario: A usable record with no entry for the pointer, and a dead pointer
- **WHEN** the record holds only the `project` entry of another project, the pointer names the removed folder `2.3.0`, and a session of `2.3.1` starts outside that project
- **THEN** the pointer is left as it is

### Requirement: The entry that applies to the pointer

The entry that applies to the pointer SHALL be the record's counted `user` entry. With no counted `user` entry (a project-only install) there SHALL be no machine-wide version: it SHALL be the entry that applies to the session's working folder, so the commands on PATH follow the last session started in a project whose entry names its code.

#### Scenario: A project-only install
- **WHEN** the key holds only `project` entries, project A at `2.3.1` and project B at `2.3.2`, and a session starts in project A after one in project B
- **THEN** the pointer names `2.3.1`

#### Scenario: A user entry and a project entry
- **WHEN** the `user` entry names `2.3.2`, project B's entry names `2.3.1`, and a session of `2.3.1` starts in project B
- **THEN** the pointer is left on `2.3.2`

### Requirement: When an explicit command moves the pointer

`o2b install-cli` and `o2b update` run from plugin-cache code SHALL follow the rules of a session start, except that a dead pointer whose path names no readable version SHALL count as older than every version, so they set it. `o2b install-cli` SHALL exit 1 and name `scripts/o2b install-cli` of the folder that the entry applying to the pointer names, when that is another folder.

#### Scenario: A dead pointer with no readable version
- **WHEN** the record does not parse, the pointer names a removed folder whose name is not a version, and `o2b install-cli` runs from the cache folder `2.3.1`
- **THEN** the pointer names `2.3.1`

#### Scenario: From a folder the record no longer names
- **WHEN** `o2b install-cli` runs from the cache folder `2.3.1` while the `user` entry names `2.3.2`
- **THEN** nothing changes, the command exits 1 and its output names `scripts/o2b install-cli` of `2.3.2`

### Requirement: Launcher writes are serialized, atomic and never go back a format

A writer SHALL hold the launcher folder's lock, treated as stale after 60 seconds, and abort when the lock is lost; write each file by an atomic rename; and replace a bin entry by an atomic rename on Linux and macOS. The folder's format SHALL be read from the second line of its `o2b` script, a missing script meaning no folder; a lower-format writer SHALL leave the folder whole, a same-format one rewrite a script whose body differs.

#### Scenario: Two session starts at once
- **WHEN** two sessions of the installed version start together on a machine with no launcher
- **THEN** the folder ends with one complete set of scripts and one pointer, and no command run meanwhile sees a partial file

#### Scenario: Two versions at once
- **WHEN** a session start of `2.3.1` and an update of the installed `2.3.2` run together on a machine with no pointer
- **THEN** the pointer ends on `2.3.2`, whichever runs first

#### Scenario: A newer format
- **WHEN** the folder holds scripts of a format higher than the one the installed version writes, at a session start
- **THEN** neither the scripts nor the pointer change

### Requirement: A writer publishes only while it holds the lock

A writer SHALL verify that it still holds the launcher folder's lock immediately before each publication: once the file or entry it publishes is complete at its temporary name, right before the rename of the pointer, of each script, of the list of bin folders and of each bin entry. It SHALL give up without publishing when it does not hold the lock. A writer that no longer holds the lock SHALL leave the lock of the writer that took it over in place.

#### Scenario: A writer paused past the stale time
- **WHEN** a writer that holds the lock is paused for more than 60 seconds, another writer takes the lock over and sets the pointer, and the first then goes on
- **THEN** the first writes nothing and reports that it lost the lock, and the pointer names what the second set

#### Scenario: A writer paused during its pointer write
- **WHEN** a writer that holds the lock is paused after its temporary pointer is written and before its rename, another writer takes the lock over and sets the pointer, and the first then goes on
- **THEN** the first does not rename its pointer, reports that it lost the lock, and the pointer names what the second set

#### Scenario: A session start paused between two entries
- **WHEN** a session start moved its first entry to the launcher and is paused before the next, and `o2b uninstall --remove-cli` takes the lock over and removes the launcher folder
- **THEN** the session start moves no further entry, reports that it lost the lock, and no entry dangles into the removed folder

#### Scenario: A writer paused right after it took the lock
- **WHEN** a writer is paused after the lock folder was made for it and before it writes its token, and another writer takes the lock over and still holds it when the first goes on
- **THEN** the first writes no token and publishes nothing, and the second still holds the lock

#### Scenario: A writer overtaken after its last write
- **WHEN** a writer gave up its token and is paused before its lock folder is removed, or exits while paused, and another writer takes the lock over
- **THEN** neither the first writer's release nor its clean-up at exit removes the lock folder of the second, and the second still holds the lock

#### Scenario: A Windows entry that meets a sharing violation
- **WHEN** the rename of a Windows bin entry fails with a sharing violation and the writer loses the lock while it waits to try again
- **THEN** the writer does not try again, the entry stays as it was and no temporary file is left

### Requirement: A script is in order only when its body, kind and mode are

A writer SHALL write a launcher script again when its body differs, when it is not a regular file, or, on Linux and macOS, when its mode is not 0755, whatever its contents.

#### Scenario: A script that lost its execute bits
- **WHEN** a launcher script holds the body of the current format with mode 0644 at a session start, `o2b install-cli` or `o2b update`
- **THEN** it is written again with mode 0755

### Requirement: The launcher's files are read without waiting

Every file of the launcher folder a step reads (its scripts, its list of bin folders, the lock's token, the pointer) and every Windows entry of a bin folder SHALL be read only when it is a regular file under a size cap, opened without waiting; anything else SHALL read as missing, so a session start never waits on a FIFO or reads a flood.

#### Scenario: A FIFO in the launcher folder or the bin folder
- **WHEN** the launcher folder's `o2b` or its list of bin folders is a FIFO, or a Windows entry `o2b.cmd` of the bin folder is a FIFO
- **THEN** the step reads it as missing and ends in time

### Requirement: The pointer holds one path and nothing runs from its text

A pointer SHALL be usable only when it is exactly one line, its line end included, of at most 4096 bytes, holding an absolute path of the platform with no control character and no quote of either kind, and on Windows none of `% ! ^ & | < > "`. Both launchers SHALL check the text before they name any target, and for any other text SHALL print their line of a missing version (on POSIX naming `an unusable pointer`) and exit as for one, never expanding the text in a command.

#### Scenario: Characters a shell would act on
- **WHEN** on Linux the installed root's path holds a space, `$`, `;`, `&`, `%` and `!`
- **THEN** the launcher runs that root's script, and no other command runs

#### Scenario: A pointer that names no absolute path
- **WHEN** the pointer holds `.`, a relative path, a second line, a NUL or no line end, and `o2b` runs from a repository that holds an executable `scripts/o2b`
- **THEN** the launcher prints its line naming `an unusable pointer`, exits 127, and the repository's script does not run

#### Scenario: A pointer that would close a quote on Windows
- **WHEN** the Windows pointer holds `C:\missing" & echo INJECTED & rem "`
- **THEN** the launcher prints its line, exits 9009, and nothing of the text runs

### Requirement: A writer names only a path the launcher accepts

A writer SHALL refuse a root whose real path would not pass the rule of the pointer, and report it. It SHALL treat a pointer that does not pass the rule, or is not a regular file, as missing.

#### Scenario: A line break or a quote in the path
- **WHEN** the installed root's path holds a line feed, a control character or a quote
- **THEN** no pointer is written and the outcome names the reason

### Requirement: The launcher folder belongs to the user

On Linux and macOS a writer SHALL create the launcher folder with mode 0700 and the pointer with mode 0600, SHALL set mode 0700 on an existing launcher folder of the user and 0600 on its pointer, and SHALL write nothing into one owned by another user, root included, the outcome saying the launcher was refused. The launcher SHALL run a pointer only when the pointer and its folder are owned by the effective user, or the effective user is root.

#### Scenario: A folder of the user made under umask 002
- **WHEN** the user's launcher folder has mode 0775 at a session start
- **THEN** its mode becomes 0700 and the step goes on

#### Scenario: A folder of another user
- **WHEN** the launcher folder is owned by another user
- **THEN** nothing in it changes and the outcome says the launcher was refused

#### Scenario: Run as root
- **WHEN** `sudo o2b --version` runs through the launcher of the user
- **THEN** the pointer's version runs

#### Scenario: A pointer of another user
- **WHEN** the pointer file is owned by another user
- **THEN** the launcher prints the line of a missing pointer and runs nothing


### Requirement: The launcher runs nothing another user could change

On Linux and macOS the launcher SHALL run nothing when its folder or its pointer is writable by its group or by others, or when the pointer is a symbolic link, for root too; it SHALL print one line naming `install-cli` instead.

#### Scenario: A folder or a pointer another user could change
- **WHEN** the user's launcher folder or pointer is writable by its group or by others, or the pointer is a symbolic link
- **THEN** the launcher prints its line naming `install-cli` and runs nothing, also as root

### Requirement: The Windows launcher carries the protections of the product's own scripts

The Windows launcher SHALL run with delayed expansion switched off and with the current folder left out of command lookup, as `scripts/o2b.cmd` does, start no runtime itself, and hand over to `<root>\scripts\<name>.cmd` with `%*` so that standard input and the exit code pass through.

#### Scenario: A hostile working folder
- **WHEN** `o2b` runs through the launcher from a folder that holds a `bun.cmd`, with a Bun on PATH
- **THEN** the root's `scripts\o2b.cmd` runs with the Bun on PATH and the folder's `bun.cmd` does not

#### Scenario: A root path cmd.exe would act on
- **WHEN** the installed root's path holds `%` or `!` on Windows
- **THEN** no pointer is written and the outcome names the reason

### Requirement: The session start moves entries of a plugin cache to the launcher

At a session start, once the launcher's scripts are in place and its pointer names a root that holds `scripts/o2b`, an entry that leads to, or dangles into, an Open Second Brain `scripts/<name>` under a plugin cache SHALL lead to the launcher. An entry into the launcher folder, a checkout, a stable folder or a foreign file, a real file and a missing entry SHALL stay as they are. When the launcher is refused, no entry SHALL change.

#### Scenario: A per-version entry of an earlier release
- **WHEN** `~/.local/bin/o2b` leads to `scripts/o2b` of the cache folder `2.3.0` and the first session of the installed `2.3.1` starts
- **THEN** the entry leads to the launcher and the pointer names `2.3.1`

#### Scenario: A stable-directory install
- **WHEN** the entry leads to `scripts/o2b` of a checkout outside every plugin cache
- **THEN** nothing changes, also when the session runs from a plugin cache

#### Scenario: The launcher cannot be written
- **WHEN** the launcher folder is refused and the entries lead to the cache folder `2.3.0`
- **THEN** the entries are left as they are and the outcome says the launcher could not be written

### Requirement: Explicit install-cli follows the install it runs from

`o2b install-cli` from a plugin-cache install SHALL write the launcher, move the pointer under the rule of an explicit command, point the three entries at the launcher, and print why the record or a version folder is not trusted when one is not. From a checkout or a registry package it SHALL link the entries to that install's scripts as before.

#### Scenario: From the installed cache folder
- **WHEN** `o2b install-cli` runs from the installed cache folder `2.3.1` on a machine with no entries
- **THEN** the three entries lead to the launcher and the pointer names `2.3.1`

#### Scenario: A record that is not trusted
- **WHEN** `o2b install-cli` runs while the record is writable by others
- **THEN** its output says the record is not used because others can write it

#### Scenario: From a checkout
- **WHEN** `o2b install-cli` runs from a checkout while the entries lead to the launcher
- **THEN** the entries lead to the checkout's scripts

### Requirement: Explicit install-cli writes each entry exactly

`o2b install-cli` from a plugin-cache install SHALL count an entry as in place only when it leads to exactly the launcher's script of its name and that script exists (on Windows, when its whole body is the one written for that script), and write any other entry into the launcher folder again. The bin folder SHALL join the launcher folder's list of bin folders, under the lock, before its entries are written.

#### Scenario: An entry that dangles into the launcher folder
- **WHEN** `o2b install-cli` runs from the installed cache folder while `~/.local/bin/o2b` leads to a missing file of the launcher folder
- **THEN** the entry leads to the launcher's `o2b` afterwards

### Requirement: Explicit install-cli publishes only into a listed bin folder, under the lock

`o2b install-cli` from a plugin-cache install SHALL write its entries while its step still holds the launcher folder's lock. When its bin folder cannot join the launcher folder's list, because the folder holds a newer format that this version leaves whole, it SHALL publish no entry there, exit 1, and say why, naming the newer version's `install-cli` with that bin folder.

#### Scenario: A bin folder a newer format does not list
- **WHEN** the launcher folder holds scripts of a newer format whose list does not name `<folder>`, and `o2b install-cli --bindir <folder>` runs from the installed cache folder
- **THEN** no entry is written in `<folder>`, the command exits 1, and its output names the newer format and `<pointer root>/scripts/o2b install-cli --bindir <folder>`

### Requirement: An update moves the pointer and the entries

`o2b update` SHALL run the step of the session start under the rule of an explicit command and report its outcome in one line of its text and in the `cli_links` object of `--json` (the pointer's state and root, each entry's outcome, the reason when refused); the outcome SHALL never change the exit code. `--dry-run` SHALL run neither step and report no `cli_links`.

#### Scenario: A machine with per-version entries
- **WHEN** `o2b update` runs from the installed `2.3.1` while the entries lead to the cache folder `2.3.0`
- **THEN** the entries lead to the launcher, the pointer names `2.3.1`, and the exit code is the one the update gives otherwise

### Requirement: Uninstall removes the entries before the launcher

`o2b uninstall --remove-cli` SHALL first remove the entries of its bin folder that lead to the launcher or into its own install's scripts, then remove the launcher folder once no entry of that bin folder, nor of any bin folder the launcher folder lists, leads to it, and SHALL leave every other entry. While a listed bin folder still holds such an entry, it SHALL keep the launcher folder and name that bin folder.

#### Scenario: Removal through the launcher
- **WHEN** the three entries lead to the launcher and `o2b uninstall --remove-cli` runs
- **THEN** the entries are gone, then the launcher folder

#### Scenario: Another bin folder still uses the launcher
- **WHEN** `o2b install-cli --bindir <folder>` pointed the entries of another folder at the launcher, and `o2b uninstall --remove-cli` runs for `~/.local/bin`
- **THEN** the launcher folder stays, the output names that folder, and its entries keep working

### Requirement: Uninstall holds the launcher's lock

`o2b uninstall --remove-cli` SHALL remove its entries, look at the listed bin folders and remove the launcher folder under the launcher folder's lock, waited for as long as `o2b install-cli` waits; when the lock cannot be taken, it SHALL remove the entries of its bin folder, keep the launcher folder, say so and exit 1. On Windows it SHALL judge each `.cmd` file of a listed bin folder under its own file name.

#### Scenario: An install in progress in another bin folder
- **WHEN** `o2b install-cli` of the default bin folder holds the lock and has not yet written its entries, and `o2b uninstall --remove-cli` runs for another bin folder
- **THEN** the uninstall waits for the lock, finds the install's entries, keeps the launcher folder and names that bin folder, and every entry the install wrote works

#### Scenario: An uninstall overtaken after it removed the launcher folder
- **WHEN** `o2b uninstall --remove-cli` removed the launcher folder and is paused, and another writer takes the lock over
- **THEN** the uninstall leaves the lock folder and the token of that writer in place

#### Scenario: Two bin folders on Windows
- **WHEN** on Windows `o2b install-cli` pointed the `.cmd` entries of `~/.local/bin` and of another bin folder at the launcher, and `o2b uninstall --remove-cli` runs for `~/.local/bin`
- **THEN** the launcher folder stays and the output names the other bin folder

### Requirement: The ownership statement names the launcher

The statement of what Open Second Brain leaves outside the vault SHALL name the launcher folder and its pointer in the row of the CLI entries, with `o2b install-cli` and the session start as what creates them and `o2b uninstall --remove-cli` as what removes them.

#### Scenario: The row of the CLI entries
- **WHEN** the ownership statement is printed
- **THEN** the row of the CLI entries names the launcher folder and says the entries follow the pointer that only the installed version moves

### Requirement: The doctor reports the launcher

`o2b doctor` SHALL report one check of the launcher: whether the entries lead to it, whether its scripts are in order (regular files, mode 0755 on Linux and macOS, the bodies of the current format) and, on Linux and macOS, whether its folder or pointer could be changed by another user, the root its pointer names and whether that root holds its scripts, the version the record installs for the user, and why the record or a version folder is not trusted when one is not.

#### Scenario: A record others can write
- **WHEN** `o2b doctor` runs while the record is writable by others
- **THEN** the launcher check fails and its message says the record is not used because others can write it
