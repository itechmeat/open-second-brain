# session-checkout-state Specification Delta

## Purpose

What digests and handoffs record about the state of a checkout, how private that record is, and how the next session learns what has moved.

## ADDED Requirements

### Requirement: Digests and handoffs record the state of the checkout

A session digest and a handoff written from a repository SHALL record the repository, the branch, the commit and the writing device as they were at the time of the write. A value git cannot attest SHALL be left out. A record written outside a repository, or on behalf of a caller that is not local, SHALL carry none of them.

#### Scenario: A digest written on a branch
- **WHEN** a digest is written in a checkout on `main` at commit `abc1234`
- **THEN** the record holds the repository, the fingerprint of `main`, the full commit and the device

#### Scenario: A digest written outside a repository
- **WHEN** a digest is written in a folder that is no repository
- **THEN** the record holds no such field

#### Scenario: A remote caller
- **WHEN** a digest is written through a transport below local reach
- **THEN** the record holds no such field

### Requirement: The recorded checkout stays private and changes no identity

The repository SHALL be stored as its project name with a fingerprint of its remote, and the branch as a fingerprint, so that the record names neither a host, a path nor a branch. The values SHALL NOT enter a content hash, a dedupe key or an idempotency check, SHALL be stored in the partition of their record, and SHALL NOT appear in an answer about a digest. A search at local reach MAY show them with the handoff it finds, as it shows any field of a page.

#### Scenario: A retry after a commit
- **WHEN** the same digest is written again after a commit was made
- **THEN** the first record is returned and no second one is written

#### Scenario: A branch with a telling name
- **WHEN** a digest is written on a branch of any name
- **THEN** the stored record does not hold that name

### Requirement: The session start says what moved

Where the block of a session start shows a digest or a handoff that records its checkout, it SHALL say before the next steps how the present checkout differs from the recorded one: the same commit, another branch, another commit, a commit this checkout does not hold, named files that are gone, or a record of another device. It SHALL state no cause of a difference. A record without these values SHALL lead to no such line.

#### Scenario: Nothing moved
- **WHEN** a digest was stamped on `main` at `abc1234` and the session starts on `main` at `abc1234`
- **THEN** the block says that the checkout is at the same commit

#### Scenario: The commit moved
- **WHEN** the same digest is resumed on `main` at `def4567`
- **THEN** the block names `abc1234` as the recorded commit and `def4567` as the present one

#### Scenario: Another branch
- **WHEN** a digest was recorded on `feat/a`, this checkout has that branch and is on `main`
- **THEN** the block names both branches

#### Scenario: Another repository of the same name
- **WHEN** the newest digest of the project's name was written in a repository with another remote
- **THEN** it is not shown

#### Scenario: A repository that got its remote later
- **WHEN** the newest digest was written on the present branch before the repository had a remote
- **THEN** it is shown as one of this branch

#### Scenario: A record without a checkout
- **WHEN** the newest digest was written outside a repository
- **THEN** the block shows it and says nothing about the checkout

### Requirement: A named file is looked for only where it was named

The block SHALL look for a named file only when the record is of this device and the present branch and names the file by an absolute path.

#### Scenario: A record of another branch
- **WHEN** a digest of another branch names a file by an absolute path and the file is gone
- **THEN** the block says nothing about the file

### Requirement: A handoff names its session

`o2b brain handoff` SHALL store the session id the transcript names, unless the caller gives one. For a transcript that names none, and for the log of a subagent, which names its parent's session, it SHALL store the name of the file without its extension.

#### Scenario: A handoff written from a transcript file
- **WHEN** a handoff is written from a transcript that names session `s-1`
- **THEN** its session id is `s-1`, and the digest and the events of `s-1` belong to the same session

### Requirement: A handoff names its project

A handoff, and a digest written by a command or a tool that is given no project, SHALL carry the project of the folder it is written in, where there is one; a handoff made from a transcript that names the folder of its session SHALL carry the project of that folder. Where the transcript names no folder, the project and the checkout of the folder the command runs in SHALL fill a page that holds neither, and SHALL replace nothing a page holds.

#### Scenario: A session that ended a second time outside a repository
- **WHEN** a session leaves a handoff from a repository and, later that day, another from a folder that is none
- **THEN** the page names no project and holds nothing of the checkout of the first

#### Scenario: The command, a transcript that names no folder and a page of the session
- **WHEN** the page of the session names its project and checkout and the command writes it again from another folder
- **THEN** the page keeps both
