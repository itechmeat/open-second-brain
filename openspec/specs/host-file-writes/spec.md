# host-file-writes Specification

## Purpose

State what a write to a file of the host or of another program keeps: its access, its place behind a link, and its text when it cannot be read.

## Requirements

### Requirement: A replaced file keeps its access

On a system with file modes, a write through `atomicWriteFileSync` that names no mode SHALL leave an existing file with its mode and group, except that a file closed to its owner SHALL open to that owner. Where the group cannot be kept, the group's rights SHALL be dropped, and others SHALL keep no right that group did not have. No temporary file of the write SHALL have a mode that grants its group or others more than the mode of the original.

#### Scenario: A file with an access list is rewritten
- **WHEN** a file that has an access list is replaced by a write that names no mode
- **THEN** the list is not carried over, and the group receives the mask of that list

#### Scenario: A file closed to its own owner is rewritten
- **WHEN** a file with mode 0000 is replaced by a write that names no mode
- **THEN** its owner can read and write the new file, and its group and others still have no right

#### Scenario: A private configuration is edited
- **WHEN** Open Second Brain is installed into a host whose configuration has mode 0600, and uninstalled again
- **THEN** the file has mode 0600 after each step, and so has every temporary file on the way

#### Scenario: A private managed file is upgraded
- **WHEN** an upgrade rewrites a managed file of mode 0600
- **THEN** the file keeps the mode and the snapshot taken first is readable by its owner only

### Requirement: A file of another program is written where it is kept

A write into the configuration of another program SHALL go through a symbolic link into the file it names and leave the link. A file that did not exist SHALL be created with mode 0600.

#### Scenario: The configuration is a link
- **WHEN** Open Second Brain is installed into a host whose configuration is a symbolic link
- **THEN** the link is still a link and the file it names holds the change and its former content

#### Scenario: The link names an absent file
- **WHEN** the folder of that file exists
- **THEN** the file is created private and the link stays

#### Scenario: The link leads into an absent folder
- **WHEN** the folder of the file a link names does not exist
- **THEN** the write is refused, naming the link and the file, and no folder is created

### Requirement: An unreadable configuration is not replaced

A write into the configuration of another program SHALL be refused when the existing file cannot be read.

#### Scenario: The file denies reading
- **WHEN** Open Second Brain is installed into a host whose configuration it may not read
- **THEN** the installation fails and the file holds what it held
