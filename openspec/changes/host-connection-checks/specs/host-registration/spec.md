# Spec Delta: host-registration

## Purpose

What an update may write into the settings file of a host, and what it keeps.

## ADDED Requirements

### Requirement: An update repairs a registration that is ours and stale

`o2b update` SHALL write the entries of Open Second Brain in a host's file again when they are the entries an earlier run wrote and differ from what this version writes. It SHALL NOT add an entry to a host that has none, with or without `--force`. A second run right after a first SHALL change no file.

#### Scenario: The host saved its own settings after the install

- **WHEN** a host rewrote its settings file after the install without changing the entries of Open Second Brain, and this version writes other entries
- **THEN** the update writes the entries again, keeps every other key of the file, and reports the host as applied

#### Scenario: The host has no entry

- **WHEN** the manifest names a host whose file holds none of the entries
- **THEN** the update reports the host as not installed, and the file keeps its bytes

#### Scenario: Only the hooks of Grok Build are left

- **WHEN** the user took the servers out of its settings file and left its hooks file
- **THEN** no update adds the servers, with or without `--force`, and the output names the settings file and the install command that does

#### Scenario: The update runs twice

- **WHEN** an update that repaired an entry is followed by another
- **THEN** the second changes no host file and no manifest, and makes no copy, except for a host whose own command line hides what it holds

#### Scenario: The entry of another brain

- **WHEN** the entry names another vault, and that vault holds a record of this host
- **THEN** the entry is left to that brain, and the output says so

#### Scenario: The vault was moved

- **WHEN** the entry names the former place of the vault, where no record is left
- **THEN** the entry is written again

#### Scenario: The block has another shape

- **WHEN** the part of the file that should hold the servers is no object
- **THEN** the update reports an error that names the file, with or without `--force`, and the file keeps its bytes

### Requirement: An entry changed by hand is kept

For every host, an entry that is neither what this version writes nor what the last install recorded SHALL count as changed by hand, and so SHALL one of two entries that was removed. The update SHALL keep it, name the host and `--force`, and exit 4. A key that the host itself keeps in an entry SHALL NOT count as an edit, and SHALL be kept.

#### Scenario: One of the two entries was removed

- **WHEN** the user deleted one of the two entries and runs `o2b update`
- **THEN** the entry is not added back, and the output names the host and `--force`

#### Scenario: The host switched an entry off

- **WHEN** the host added its own switch to an entry that is stale
- **THEN** the entry is written again and the switch stays

#### Scenario: Only the switch differs

- **WHEN** an entry differs from what this version writes by nothing but a key of the host
- **THEN** the update counts it as up to date and changes no file

#### Scenario: The user looks before the update

- **WHEN** `o2b update --dry-run` runs over an entry changed by hand
- **THEN** it reports the host, the hint and the exit code that the update itself would

#### Scenario: The kept entry cannot start

- **WHEN** an entry changed by hand names a program that is proved absent
- **THEN** `o2b doctor` fails and names `o2b update --target <host> --force`

### Requirement: A registration that Copilot CLI holds is written anew

Where Copilot CLI holds the registration, its command line names the servers and not what they say. There only a removed entry SHALL count as changed by hand, and every update SHALL register the entries anew for the brain it runs for.

#### Scenario: Both servers are registered

- **WHEN** `o2b update` runs and the command line of Copilot CLI names both servers
- **THEN** both are registered again, and the output says that no copy was made

#### Scenario: One server was removed

- **GIVEN** a record of this registration in the brain the update runs for
- **WHEN** the user removed one of the two servers there and runs `o2b update`
- **THEN** neither is registered again, and the output names the host and `--force`

### Requirement: An entry without a recorded hash is judged by its content

Where no hash was recorded, an entry SHALL count as ours when its command, its flags, its variable names and its keys are ones a version of Open Second Brain writes for that host. The time of the file SHALL NOT decide, except for the hooks file of Grok Build, which only the user and Open Second Brain write: where its hooks are not those of this version, it counts as changed by hand when it was saved after the install.

#### Scenario: An entry of an earlier release, without a hash

- **GIVEN** a registration of a release that recorded no hash, in a file the host has written to since
- **WHEN** `o2b update` runs
- **THEN** the entries are written again, and the settings of the host stay

#### Scenario: A command that is not ours

- **GIVEN** the same registration, whose command the user replaced by a program of their own
- **WHEN** `o2b update` runs
- **THEN** the entry is kept and named

### Requirement: The earlier bytes of a host file are kept

Before a run changes an existing host file, it SHALL copy its bytes to a new file beside it that only the user can read, and print its path. When the copy cannot be made, the host file SHALL stay as it is. A run that changes nothing SHALL make no copy. The path SHALL also be printed when a later step of the same run fails.

#### Scenario: A repair

- **WHEN** an update writes an entry again
- **THEN** the copy holds the bytes from before, has mode 0600 on a system with file modes, and its path is in the output

#### Scenario: The copy cannot be written

- **WHEN** the folder of the host file refuses a new file
- **THEN** the host is reported as an error, and its file keeps its bytes

#### Scenario: A later step fails

- **WHEN** the settings file of a host was written and the next file of that host cannot be
- **THEN** the error names the reason and the copy of the settings file, and the next update still knows the entries as its own

#### Scenario: The host changes its own file

- **WHEN** Codex writes the registration through its command line
- **THEN** a copy from before that call exists if the file changed, and none if it did not

#### Scenario: The file of the host is not known

- **WHEN** Copilot CLI writes the registration through its command line
- **THEN** the output says that no copy was made

### Requirement: A printed fix repairs what it is printed for

Every fix line the readiness report prints for a registration that Open Second Brain can repair SHALL be a command that acts on the named host. Where only the user can act, because the program of the host cannot be reached or the host has to be started again, the line SHALL say what to do.

#### Scenario: The registered program is gone

- **WHEN** the readiness report proves the program of a registration absent and its fix line is run
- **THEN** the registration names a program that exists
