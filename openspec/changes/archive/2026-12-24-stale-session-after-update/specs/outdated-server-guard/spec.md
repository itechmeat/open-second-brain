# outdated-server-guard Specification Delta

## Purpose

Stops a long-lived Open Second Brain tool server from writing once the machine has another version installed for its working folder than the one the server runs, judged by the host's checked install record rather than by what lies beside the server's own code.

## ADDED Requirements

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
