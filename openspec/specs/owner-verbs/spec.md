# owner-verbs Specification

## Purpose

Which commands and settings are the owner's alone, how the program tells that the owner runs one, and what a refused caller is told.

## Requirements

### Requirement: The program checks who runs an owner's verb

An owner's verb SHALL run only when one of standard input, output and error is a terminal and the environment holds no name of an agent's shell call, or when the call states `--as-owner`, or when the brain of the call is a scratch brain. This SHALL hold on every host, with or without its hooks.

#### Scenario: A wrapper with computed words

- **WHEN** an agent's shell with no terminal runs `run() { o2b "$@"; }; run brain pulse done 5` against the real brain
- **THEN** the program exits 1 with reason `owner-only`, and the item is unchanged

#### Scenario: A script file

- **WHEN** an agent runs a script file that holds `o2b brain settings set repairs.off all`
- **THEN** the program exits 1 with reason `owner-only`, and the setting is unchanged

#### Scenario: A stripped environment

- **WHEN** the verb is run with an empty environment and no terminal
- **THEN** it is refused the same way

#### Scenario: An agent's call with a terminal

- **WHEN** a host gives an agent's shell call a terminal and sets its name in the environment
- **THEN** the verb is refused

#### Scenario: The owner's terminal

- **WHEN** the owner runs the verb in a terminal, with its output piped or not
- **THEN** it runs as before, with no question

#### Scenario: Another verb

- **WHEN** an agent runs `o2b brain pulse list` or `o2b brain settings set` of a setting that is not the owner's
- **THEN** it runs as before

### Requirement: The settings that hold a boundary are the owner's to set

`o2b brain settings set` and `unset` of every setting that `brain_settings` refuses with `operator_only_setting` SHALL be owner's verbs. The tool and the command SHALL read these settings from one list.

#### Scenario: The settings of the list

- **WHEN** an agent's shell with no terminal sets or unsets every field of the `integrity` block, `notes.read_paths`, `vault.ignore_paths`, `vault.include_paths`, `write_binding.path_prefixes`, `sessions.ignore_patterns`, `sessions.stateless_patterns`, `sessions.ignore_message_patterns`, `guardrails.promotion_min_signals`, `guardrails.promotion_min_distinct_agents`, `guardrails.promotion_min_age_days`, `guardrails.instruction_file_max_lines`, `guardrails.untrusted_source_delimiting`, `guardrails.provenance_trust_ordering`, `guardrails.owner_scoped_facts`, `guardrails.ambient_writeback`, `dream.apply_drafts`, `decision_model.enabled`, `permissions.document`, `vault_map.document`, `topics.new_min_records`, `topics.new_min_sessions`, `topics.new_min_notes`, `topics.new_min_note_sessions`, `topics.new_min_note_days`, `topics.quiet_days`, `migration.silent_device_days`, `pulse.project_order`, `pulse.project_names`, `repairs.off` or `rules.strike_limit`
- **THEN** the program exits 1 with reason `owner-only`, and the setting is unchanged

#### Scenario: The command the tool's refusal names

- **WHEN** `brain_settings` refuses an agent's set of `notes.read_paths`, and the agent runs the command the refusal names, without the statement
- **THEN** the program exits 1 with reason `owner-only`, the setting is unchanged, and the hook denies the call where it is written out

#### Scenario: The name of such a setting as a value

- **WHEN** an agent runs `o2b brain settings set dream.auto false --agent integrity`
- **THEN** it runs as before

#### Scenario: A later field of a guarded block

- **WHEN** the block `integrity` gains a field
- **THEN** setting it is an owner's verb without another entry

### Requirement: The owner's texts and judgments are the owner's to write

`o2b brain standing-rules set` and `clear`, `o2b dream queue approve` and `reject`, and `o2b brain schema apply` with `--adopt-unattested` SHALL be owner's verbs. Reading these, `o2b dream queue retry` and `cancel`, and `o2b brain schema apply` without that flag SHALL run as before.

#### Scenario: The standing rules

- **WHEN** an agent's shell with no terminal runs `o2b brain standing-rules set --file rules.md` or `o2b brain standing-rules clear`
- **THEN** the program exits 1 with reason `owner-only`, the rules are unchanged, and `o2b brain standing-rules show` still prints them

#### Scenario: A text held for review

- **WHEN** an agent's shell with no terminal runs `o2b dream queue approve <id>` or `o2b dream queue reject <id> --reason x`
- **THEN** the program exits 1 with reason `owner-only`, and the text still waits

#### Scenario: Schema records nobody attested

- **WHEN** an agent's shell with no terminal runs `o2b brain schema apply --adopt-unattested`
- **THEN** the program exits 1 with reason `owner-only`, and the same command without the flag runs as before

### Requirement: Who may reach the brain over the network is the owner's to say

`o2b mcp token mint`, `limit` and `rotate`, and `o2b bootstrap` with `--token` or `--rotate` SHALL be owner's verbs. `o2b mcp token revoke` and `list`, `o2b mcp http`, `o2b uninstall` and every other call of `o2b bootstrap` SHALL run as before.

#### Scenario: A token

- **WHEN** an agent's shell with no terminal runs `o2b mcp token mint --agent ada`, `o2b mcp token limit --name mcp_token_ada --expires never` or `o2b bootstrap --target codex --token`
- **THEN** the program exits 1 with reason `owner-only`, prints no token, and the tokens are unchanged

#### Scenario: A setup script

- **WHEN** a script of the owner runs `o2b bootstrap --target codex --agent reviewer --token --as-owner` with no terminal
- **THEN** the host is registered and the token is printed once, as before

#### Scenario: Taking an access away

- **WHEN** an agent's shell with no terminal runs `o2b mcp token revoke --name mcp_token_ada`
- **THEN** the token is revoked, as before

### Requirement: A form that writes nothing needs no proof

`--help`, `o2b view accept` without `--apply`, and `--dry-run` of `o2b brain repair undo` and `o2b brain schema apply` SHALL run for every caller, and the hook SHALL let them pass. A command that has no dry run SHALL refuse `--dry-run` and write nothing.

#### Scenario: A preview

- **WHEN** an agent runs `o2b view accept about-me.md` or `o2b brain repair undo --rule x --dry-run`
- **THEN** it prints what the change would do, and the store is unchanged

#### Scenario: A command that has no dry run

- **WHEN** an agent runs `o2b brain rules classify x --dry-run` or `o2b brain repair withdraw x --dry-run`, also with `undo` as the value of a flag
- **THEN** it is refused `owner-only`, and the owner's own call with the flag exits 2 and writes nothing

#### Scenario: The command of a preview, run as it is

- **WHEN** an agent runs the `command` field of `o2b view accept <page> --json` as it stands
- **THEN** the program refuses it `owner-only`, and only the words beside the field say what the owner adds

#### Scenario: The word as a value

- **WHEN** a call is `o2b brain pulse done 5 --note --help` or `o2b brain pulse name web -- --help`
- **THEN** the word is no request for help, and the call is refused

### Requirement: A refused call says what to do instead

Every other call SHALL exit 1 with reason `owner-only` and write nothing. The refusal SHALL name what an agent does instead and the help that says how the owner runs the command without a terminal, and SHALL NOT name the flag itself.

#### Scenario: An agent's call

- **WHEN** an agent's call of `o2b brain pulse done 5` is refused
- **THEN** the text says to write the board with `brain_pulse` or to give the owner the command, points to `o2b brain pulse --help`, and does not hold `--as-owner`

### Requirement: A command handed to the owner runs where the owner types it

Every owner's verb that the product prints for a person to type, in a refusal, a report, an instruction or the documentation of a table an agent reads, SHALL hold `--as-owner` before any `--`. One is excepted: the command the preview of `o2b view accept` prints stands without it, and the words beside it say what the owner adds.

#### Scenario: A notice only the owner ends

- **WHEN** an agent's `close` of a notice is refused `owner-ends-notice`
- **THEN** `owner_command` is `o2b brain pulse done <token> --as-owner`, and the message ends in it

#### Scenario: A display name

- **WHEN** a refusal hands over the command that names a project
- **THEN** `--as-owner` stands before the `--` that begins the name

### Requirement: The owner states a call that has no terminal

`--as-owner` before any `--` SHALL let an owner's verb run without a terminal. It SHALL be a flag of the call only; no variable and no setting SHALL stand for it. A command that is no owner's verb SHALL refuse it as an unknown flag. A child session SHALL stay refused with it.

#### Scenario: A timer

- **WHEN** a timer of the owner runs `o2b brain pulse order web api --as-owner`
- **THEN** the order is written with human authority

#### Scenario: The word as an operand

- **WHEN** a call with no terminal is `o2b brain pulse name web -- --as-owner`
- **THEN** the word is the name and not the statement, and the call is refused

#### Scenario: The word as the value of a flag

- **WHEN** a call with no terminal is `o2b brain pulse reopen o2b1 --reason --as-owner`
- **THEN** the word is the reason and not the statement, and the call is refused

#### Scenario: A child session

- **WHEN** `OPEN_SECOND_BRAIN_SESSION_ROLE` is `child` and an owner's verb of any family states `--as-owner`, on a brain that is not scratch
- **THEN** it is refused `child-session`, and nothing is written

### Requirement: A scratch brain needs no statement

A brain SHALL count as scratch when its store, its vault and the folder its pages are written to, where it has them, all lie in a temporary folder of the machine after links are resolved, or when the configuration file of the call holds `scratch_brain: true`. A temporary folder that contains the account's home folder SHALL NOT count. A brain with a folder that is, holds or lies in a folder of the brain the account's default configuration names SHALL NOT be scratch, whatever the rest says.

#### Scenario: A test

- **WHEN** a test runs an owner's verb with no terminal against a brain in the system's temporary folder
- **THEN** it runs

#### Scenario: A temporary configuration for the real vault

- **WHEN** a configuration file in a temporary folder names a vault outside it
- **THEN** the brain is not scratch, and the verb is refused

#### Scenario: A mark beside the real vault

- **WHEN** a configuration file of an agent's own holds `scratch_brain: true` and names the vault of the account's default configuration
- **THEN** the brain is not scratch, and the verb is refused

#### Scenario: A link behind a copy

- **WHEN** a store in a temporary folder holds a partition that is a link to a folder elsewhere
- **THEN** the brain is not scratch

#### Scenario: A second real brain

- **WHEN** the environment names another configuration than the default one, without `scratch_brain`, and its vault lies outside the temporary folders
- **THEN** the brain is not scratch

#### Scenario: The mark in the default file

- **WHEN** the account's default configuration holds `scratch_brain: true`
- **THEN** the mark is ignored

### Requirement: What a call opens decides whether its brain is scratch

The folders of a brain SHALL include the root its store moved to, as the marker in the old root says, and the token map beside the configuration file, for the brain of the call and for the account's own.

#### Scenario: A store that moved

- **WHEN** a store root in a temporary folder holds a marker that names the account's store
- **THEN** the brain is not scratch

#### Scenario: A configuration beside the account's

- **WHEN** a configuration file in the folder of the account's default one holds `scratch_brain: true` and names a vault of its own
- **THEN** the brain is not scratch, because both share one token map

#### Scenario: A home folder set for one call

- **WHEN** `HOME` and `USERPROFILE` name a folder inside the temporary one
- **THEN** the account's home is still the one the system records, and a brain in the temporary folder is scratch

### Requirement: One table names the owner's verbs

The program and the pre-tool hook SHALL take the owner's verbs from one table and one function that reads it. Adding a verb SHALL be one entry. The check SHALL add no file to what a command or a hook loads.

#### Scenario: Every entry is enforced

- **WHEN** each entry of the table is run through the program with no terminal and no statement, and given to the hook written out
- **THEN** both refuse it, and the store is unchanged

#### Scenario: A command nobody entered

- **WHEN** a command under `src/cli` begins to give a write the owner's authority, itself or through a function of the core that does
- **THEN** a test fails until the command is in the table or on the list of exceptions with its reason

#### Scenario: Every way into the program

- **WHEN** an owner's verb is started through `src/cli/main.ts`, `src/cli/deps-bootstrap.ts` or the launcher of the package with no terminal
- **THEN** each run is refused `owner-only`

### Requirement: An agent's record does not count for an owner's setting

The fold of the settings SHALL ignore a record of any authority but the owner's for every setting only the owner sets, and for a whole block that holds one, in every order of the records. `guardrails.ambient_writeback` and `dream.apply_drafts` SHALL be excepted, because released versions let agents set them.

#### Scenario: No record of the owner

- **WHEN** the only record for `vault.ignore_paths` is one of agent authority
- **THEN** the default holds

#### Scenario: A record of a whole block

- **WHEN** the only record is one of agent authority for `brain.vault` with a list of its own under `ignore_paths`
- **THEN** the default holds

#### Scenario: A record of the owner beside it

- **WHEN** an owner's record and a later record of agent authority exist for the same setting
- **THEN** the owner's value holds in every order of the two

#### Scenario: A stricter value from before

- **WHEN** an agent set `dream.apply_drafts` to `review` with a released version
- **THEN** the value holds

### Requirement: Letting a program write again is the owner's word

`o2b install --target <program> --allow-writes --apply` and `o2b setup` with `--allow-writes` and `--apply` SHALL be among the owner's commands. The same commands without `--apply`, and `--read-only`, SHALL be free to anybody. `--allow-writes` and `--read-only` together SHALL end with exit code 2.

#### Scenario: An agent's shell

- **WHEN** an agent runs it with `--apply`
- **THEN** it is refused as the owner's commands are, and nothing is written

#### Scenario: The plan

- **WHEN** an agent runs it without `--apply`
- **THEN** the plan is shown

### Requirement: The list of patterns is the owner's

`o2b brain redaction add` and `o2b brain redaction remove` SHALL be among the owner's commands. `list` and `check` SHALL be free to anybody at the machine.

#### Scenario: An agent adds an exception

- **WHEN** an agent runs `o2b brain redaction add "acme*" --except "acme*"`
- **THEN** it is refused and the list is as before

#### Scenario: An agent removes a pattern

- **WHEN** an agent runs `o2b brain redaction remove 1`
- **THEN** it is refused and the list is as before

### Requirement: Restoring rules and forgetting a folder are the owner's

`o2b brain rules restore --apply` and `o2b brain forget-source --folder --confirm` SHALL be commands of the owner, with the check every such command has. Their previews and the forget of a single source SHALL stay open to agents. No tool SHALL offer either of the two.

#### Scenario: An agent's shell call

- **WHEN** an agent runs one of the two with its writing flag and no statement of the owner
- **THEN** it is refused as the owner's command and nothing is written

#### Scenario: The words in another order

- **WHEN** an agent puts the flags of one of the two before its other words
- **THEN** the call is refused the same way

#### Scenario: An agent's preview

- **WHEN** an agent runs one of the two without its writing flag
- **THEN** it gets the preview

#### Scenario: One source

- **WHEN** an agent forgets one source as before
- **THEN** the call works as before
