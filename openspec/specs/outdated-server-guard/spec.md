# outdated-server-guard Specification

## Purpose

A long-lived server of a checkout install of Open Second Brain refuses a write once a shipped path under the source or hook folders that it started with is gone from the list of shipped paths, with the refusal and the mark it gives for another version. An added path, a changed size line, a reordered list, a removed path outside those folders and a list that cannot be read count as unchanged, reads are not checked, and a plugin cache is judged by its install record and version folder.

## Requirements

### Requirement: A server of a checkout refuses a write once a path it started with is gone

A long-lived server that runs from a checkout SHALL remember at its start the set of paths under `src/` and `hooks/` that the list of shipped paths at its code root names, ignoring lines that start with `#` or `?`. At the look it makes before a write it SHALL be outdated only when a remembered path is missing from the current list, with the refusal and the mark it gives for another version. A list that cannot be read SHALL count as unchanged.

#### Scenario: Files moved under a running server

- **WHEN** a server started from a checkout, a pull then moved shipped source files without changing the version, and the server is asked to write
- **THEN** it refuses that write and every later one with the message to restart the session

#### Scenario: An ordinary update

- **WHEN** the current list differs from the one at the start only by added paths, by its size lines or by the order of its lines
- **THEN** the server is not outdated for that reason

#### Scenario: A path outside the source

- **WHEN** a path that is under neither `src/` nor `hooks/` left the list
- **THEN** the server is not outdated for that reason

#### Scenario: A list that cannot be read

- **WHEN** the list is missing, is a link, exceeds 1 MiB, or no set was remembered at the start
- **THEN** the server is not outdated for that reason, and the next look comes a minute later

#### Scenario: A plugin cache

- **WHEN** the server runs from a plugin cache
- **THEN** it is judged by its install record and version folder, as before

#### Scenario: The digest of the whole list

- **WHEN** a build compares the bytes of the whole list and only a size line changed
- **THEN** the test of an ordinary update fails, because that build refuses a session that works

### Requirement: Reads are not checked for a changed tree

The guard SHALL NOT read the list at a read, and the product SHALL NOT promise that a server started before a relocation keeps working: a read that loads a moved file lazily MAY fail with a load error until the session restarts, and the documentation of the refusal SHALL say that the session is restarted after such a pull.

#### Scenario: A read after the pull

- **WHEN** the server is asked to read after source files moved under it
- **THEN** no list is read, and a route that loads a moved file lazily fails until the session restarts

#### Scenario: A server older than the guard

- **WHEN** a server started from code that remembers no set
- **THEN** it refuses nothing for a changed tree, and only a restart protects it

### Requirement: The guard takes the verdict for its own code root and working folder

A server SHALL record its own code root and its working folder when it starts. Before a tool whose kind is not `read`, at most once a minute, it SHALL take the `installed-version` verdict for them: `outdated` SHALL refuse the call and every later one of that kind with `server_outdated`, naming the installed and the running version; `current` and `unknown` SHALL let the call run and look again a minute later.

#### Scenario: A plugin update that keeps the old folder
- **WHEN** a server runs from the cache folder `2.3.1`, the applying entry moves to the version folder `2.3.2`, `2.3.1` stays in place and a minute has passed since the last look
- **THEN** the next write tool is refused with `server_outdated`, its message names `2.3.2` as installed and `2.3.1` as running, and nothing is written

#### Scenario: A rollback
- **WHEN** a server runs from the cache folder `2.3.1`, the applying entry names it and a version folder `2.3.2` stays in the cache
- **THEN** the server writes

#### Scenario: A server newer than the rollback
- **WHEN** a server started from the folder `2.3.2` and the applying entry now names `2.3.1`
- **THEN** its next write tool is refused with `server_outdated`, naming `2.3.1` as installed

#### Scenario: Two projects at two versions
- **WHEN** servers of `2.3.1` run in project A and in project B, the `user` entry moves to `2.3.2` and project B's entry keeps `2.3.1`
- **THEN** the server in project A is refused and the server in project B writes

#### Scenario: A cache folder replaced in place
- **WHEN** a server started at `2.3.1` from a folder whose `package.json` now says `2.3.2`
- **THEN** its next write tool is refused with `server_outdated`

#### Scenario: The host removed the server's folder
- **WHEN** the record is not usable, the folder the server runs from was removed and a version folder `2.3.2` exists
- **THEN** the next write tool is refused with `server_outdated`

#### Scenario: An entry that points outside the cache
- **WHEN** the record's only entry names a folder outside the plugin folder that holds a valid `package.json` of `2.9.9`
- **THEN** the server writes, since the entry does not count, and the verdict is `unknown`

#### Scenario: Nothing can be read
- **WHEN** the record is not usable and the server's own folder is still in place
- **THEN** the server writes, and the next look comes a minute later

#### Scenario: A checkout updated in place
- **WHEN** a server started from a checkout at `2.3.1` and the checkout's `package.json` now says `2.3.2`
- **THEN** the next write tool is refused with `server_outdated`, as before this change

#### Scenario: Refused for good
- **WHEN** a server was refused and the record later names its folder again
- **THEN** every later write tool is still refused until the process ends

### Requirement: The shell bridge is judged for its shell's folder

The short-lived server of the shell bridge `o2b tool-call` SHALL take the verdict for its shell's working folder, whatever the tool.

#### Scenario: The shell bridge in a project of another version
- **WHEN** `o2b tool-call brain_note` of the cache folder `2.3.1` runs from project A, the `user` entry names `2.3.1` and project A's entry names `2.3.2`
- **THEN** the call is refused with `server_outdated`, naming `2.3.2` as installed; with the two entries swapped, the call runs

### Requirement: A server started through the launcher is judged by its cache

A server that another host starts through the launcher SHALL judge by the plugin cache its code runs from, with that cache's record and its own working folder, as a server the plugin host starts does.

#### Scenario: An adapter host after a plugin update
- **WHEN** an adapter host started `o2b mcp` through the launcher while the pointer named `2.3.1`, and the `user` entry now names the version folder `2.3.2`
- **THEN** that server's next write tool is refused with `server_outdated`, naming `2.3.2` as installed
