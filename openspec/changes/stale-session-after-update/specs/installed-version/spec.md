# installed-version Specification Delta

## Purpose

Decides, from the host's install record checked in full, which Open Second Brain version a machine has installed for a working folder, and whether a given code root is that version.

## ADDED Requirements

### Requirement: Versions compare as semantic versions

A version SHALL be a semantic version `MAJOR.MINOR.PATCH` with an optional pre-release and build part, compared by semantic-version precedence: a pre-release orders below its release and build metadata is ignored. A folder name or record value that is not such a version SHALL never be a candidate and SHALL never compare older or newer than anything.

#### Scenario: Numeric order
- **WHEN** the versions `2.3.9`, `2.3.10` and `2.4.0-rc.1` are compared
- **THEN** `2.3.10` orders above `2.3.9`, and `2.4.0-rc.1` orders above both and below `2.4.0`

#### Scenario: A download folder
- **WHEN** a plugin folder holds the folders `2.3.0` and `2.3.1.tmp~16f3fc1c`
- **THEN** only `2.3.0` can be a version folder

### Requirement: A version folder lies inside its plugin folder and names its own version

A folder SHALL be a version folder of a plugin folder only when its canonical path, every link resolved, is a direct child of the plugin folder's canonical path, its name is a version, and its `package.json` names the package `open-second-brain` with that same version. On Linux and macOS the folder and its `package.json` SHALL also be owned by the user; their mode SHALL not be checked.

#### Scenario: A link out of the cache
- **WHEN** the folder `2.3.2` of the plugin folder is a symbolic link to a folder elsewhere
- **THEN** it is not a version folder

#### Scenario: A manifest of another version
- **WHEN** the folder `2.3.2` holds a `package.json` with version `2.3.1`
- **THEN** it is not a version folder

#### Scenario: A folder of another user
- **WHEN** on Linux the folder `2.3.2` is owned by another user
- **THEN** it is not a version folder

#### Scenario: A folder made under umask 002
- **WHEN** on Linux the user's own folder `2.3.2` and its `package.json` are writable by their group
- **THEN** it is a version folder

### Requirement: A manifest and a record are read only as the files that were checked

A version folder's `package.json` and the install record SHALL count only as regular files that are not symbolic links, and SHALL be read through the very file that was checked, never through a link or another file put in its place after the check.

#### Scenario: A manifest that is a link
- **WHEN** the `package.json` of the folder `2.3.2` is a symbolic link of the user, even to a manifest naming the package at `2.3.2`
- **THEN** it is not a version folder

### Requirement: The reader waits on nothing and reads a bounded amount

Every file the reader opens, a checkout's own `package.json` included, SHALL be opened without waiting and read only up to 1 MiB; a larger file, or one that is no regular file, SHALL give no version. One listing of a plugin folder SHALL look at no more than 256 of its entries, since hooks ask the reader.

#### Scenario: A manifest that is a FIFO or too large
- **WHEN** a checkout's `package.json` is a FIFO, or a version folder's `package.json` is larger than 1 MiB
- **THEN** the verdict answers at once with no version read from it

#### Scenario: A flooded plugin folder
- **WHEN** a plugin folder holds more than 256 entries
- **THEN** one listing of its version folders looks at no more than 256 of them

### Requirement: The install record of Claude Code is found from the code's own path

For code under `<home>/plugins/cache/<marketplace>/<plugin>/<folder>`, the record SHALL be `<home>/plugins/installed_plugins.json` of that same home, read with no environment variable, and its entries SHALL be those under the key `<plugin>@<marketplace>`.

#### Scenario: The default home
- **WHEN** the code runs from `~/.claude/plugins/cache/open-second-brain/open-second-brain/2.3.1`
- **THEN** the record read is `~/.claude/plugins/installed_plugins.json` and its entries are those under `open-second-brain@open-second-brain`

#### Scenario: A relocated home
- **WHEN** the code runs from a plugin cache under another Claude Code home than `~/.claude`
- **THEN** the record of that home is read, and the record under `~/.claude` is not

### Requirement: Only a checked record and checked entries count

An entry SHALL count when its `installPath` is a version folder, or is the code's own folder whose `package.json` names the package with any version. The record SHALL be usable only when it is a regular file, not a link, of at most 1 MiB that parses and holds a counted entry; on Linux and macOS it SHALL be the user's, not writable by others, and writable by its group only when that group is the user's primary group.

#### Scenario: An entry outside the cache
- **WHEN** an entry's `installPath` names a folder outside the plugin folder, or a path with `..` that leads out of it, even one holding a valid `package.json`
- **THEN** the entry does not count

#### Scenario: A record others can write
- **WHEN** on Linux the record is writable by others, writable by a group that is not the user's primary group, or is a symbolic link
- **THEN** the record is not usable

#### Scenario: A record made under umask 002
- **WHEN** on Linux the record has mode 0664 and its group is the user's primary group
- **THEN** the record is usable

#### Scenario: The own folder replaced in place
- **WHEN** the record's entry names the code's own folder `2.3.1`, whose `package.json` now says `2.3.2`
- **THEN** the entry counts, although `2.3.1` is no longer a version folder


#### Scenario: A record being rewritten
- **WHEN** the record is cut off in the middle and does not parse
- **THEN** the record is not usable

### Requirement: The own folder and a project entry are checked as strictly

The code's own folder SHALL count only with every property of a version folder but the equality of its name and its manifest's version: it SHALL lie in its plugin folder, be named as a version and, on Linux and macOS, be the user's, with a manifest of the user naming the package at a version. A `project` or `local` entry SHALL count only when its `projectPath` is absolute.

#### Scenario: The own folder with no version, or not the user's
- **WHEN** the record's only entry names the code's own folder, whose `package.json` says `dev`, is a symbolic link, or (on Linux) belongs to another user
- **THEN** the entry does not count, and the verdict is `unknown`

#### Scenario: An empty or relative project path
- **WHEN** beside the `user` entry a `project` entry names another version with the `projectPath` `""`, `.` or `work`
- **THEN** that entry does not count and applies to no working folder

### Requirement: The entry that applies to a working folder

For a working folder, the applying entry SHALL be the counted entry of scope `project` or `local` whose `projectPath` is that folder or its nearest ancestor among such entries, else the counted `user` entry; with no working folder, the `user` entry. Of two counted entries of one scope and path, the higher version SHALL apply. The machine-wide installed version SHALL be the counted `user` entry's; with none, there SHALL be none.

#### Scenario: Two projects at two versions
- **WHEN** the `user` entry names `2.3.2` and a `project` entry for project B names `2.3.1`
- **THEN** the applying entry is `2.3.2` for project A and `2.3.1` for project B and its subfolders, and the machine-wide installed version is `2.3.2`

#### Scenario: Two user entries
- **WHEN** the key holds two counted `user` entries naming `2.3.1` and `2.3.2`
- **THEN** the `user` entry that applies names `2.3.2`

#### Scenario: No user entry
- **WHEN** the key holds only a `project` entry
- **THEN** a folder outside that project has no applying entry and there is no machine-wide installed version

### Requirement: The verdict for code of a plugin cache

The verdict SHALL be `current` when the applying entry names the code's own folder and its `package.json` holds the running version; `outdated`, carrying the installed version and folder, when the applying entry names another folder or the own folder's manifest now holds another version. Without a usable record or applying entry it SHALL be `outdated` only when the own folder is gone while a version folder exists, and `unknown` otherwise.

#### Scenario: After an update
- **WHEN** code runs from the folder `2.3.1`, the applying entry now names the version folder `2.3.2`, and `2.3.1` is still in place
- **THEN** the verdict is `outdated` with the installed version `2.3.2`

#### Scenario: After a rollback
- **WHEN** code runs from the folder `2.3.1`, the applying entry names it and a version folder `2.3.2` stays in the cache
- **THEN** the verdict is `current`

#### Scenario: The other project moved on
- **WHEN** code runs from `2.3.1` in project A while the `user` entry names `2.3.2` and only project B's entry names `2.3.1`
- **THEN** the verdict is `outdated` for the code in project A and `current` for code of `2.3.1` in project B

#### Scenario: A cache folder replaced in place
- **WHEN** code started at `2.3.1` from the folder `2.3.1`, which the record's only entry still names and whose `package.json` now says `2.3.2`
- **THEN** the verdict is `outdated` with the installed version `2.3.2`, never `unknown`

#### Scenario: No record and a newer folder
- **WHEN** the record is not usable, the own folder `2.3.1` is in place and a version folder `2.3.2` exists
- **THEN** the verdict is `unknown`

#### Scenario: No record and the own folder removed
- **WHEN** the record is not usable, the own folder was removed and a version folder `2.3.2` exists
- **THEN** the verdict is `outdated` with the installed version `2.3.2`

### Requirement: The verdict for a checkout or a registry package

For code not under a plugin cache (a checkout, a marketplace clone, a registry package) the verdict SHALL compare the version of the `package.json` at the code's own root with the running version: `outdated` when they differ, carrying the version on disk and the root, `current` when equal, and `unknown` when the manifest cannot be read.

#### Scenario: An update in place
- **WHEN** a checkout that a process started at `2.3.1` now holds a `package.json` with version `2.3.2`
- **THEN** the verdict is `outdated` with the installed version `2.3.2`

#### Scenario: A clone being replaced
- **WHEN** the `package.json` at the code's root is missing while the clone is replaced
- **THEN** the verdict is `unknown`
