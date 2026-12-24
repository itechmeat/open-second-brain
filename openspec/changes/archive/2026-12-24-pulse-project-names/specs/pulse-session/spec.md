# pulse-session Specification Delta

## ADDED Requirements

### Requirement: The session block names a project by its display name

The header of a session's pulse block SHALL name the project by its display name when one is set, rendered defensively, and as before otherwise, within the block's budget of 400 characters. The block of a session in a folder with no project, before its first write, SHALL be as before this change and SHALL carry no line about an adoption.

#### Scenario: A named project
- **WHEN** the display name `My App` is set for the project of key `my-app` and a session of that project starts
- **THEN** the block's header names `My App`, and without the name it names `my-app`

#### Scenario: A name of 64 code points
- **WHEN** the project's display name is 64 code points long and the project holds open items
- **THEN** the block stays within its budget of 400 characters

#### Scenario: Before the first write from a folder with no project
- **WHEN** a session starts in a folder with no project whose 2.2.0 group nobody adopted holds open items
- **THEN** the block shows those items as it did before this change, and carries no line about the adoption

### Requirement: The session block budgets its text as printed

The budget of the session block SHALL count the block as it is printed, after its text is neutralised (a tag-like `<` printed as `&lt;`). A label too long for the least block (the header, the replies line naming no item, the count of every item) SHALL be cut with the block's ellipsis `...` to the longest prefix that fits; the budget SHALL never be raised for it.

#### Scenario: A name and summaries that grow when neutralised
- **WHEN** the display name is 21 `<b>` tags and an `x`, and the summaries of the project's items hold tags
- **THEN** the block as printed, every `<` of a tag as `&lt;`, stays within its budget of 400 characters

#### Scenario: A name too long for the block
- **WHEN** the board language is the user's language, written in letters outside the Latin script, the display name is 64 emoji, and the host measures the block in UTF-8 bytes
- **THEN** the header names the longest prefix of the name that fits followed by `...`, and the block stays within 400 bytes

### Requirement: An injected line names a project by its display name

Every line the prompt hook injects that names a project (an item of another project, the candidates of a spelling that names several items) SHALL name it by its display name when one is set, rendered defensively, and as before otherwise. Nothing else of the reply rule SHALL change.

#### Scenario: An item of a named project
- **WHEN** the display name `My App` is set for `my-app` and the owner types `=ma1 yes` in a session of another project, where `ma1` is an item of `my-app`
- **THEN** the injected line says item `ma1` belongs to project `My App`, and nothing is recorded

#### Scenario: Candidates of a spelling
- **WHEN** a spelling names two items, one of the named project `my-app`
- **THEN** the injected line names that candidate's project `My App`

### Requirement: The pre-tool hook denies the owner's naming, adoption and pulse settings

On a host whose pre-tool hook sees a shell call, the hook SHALL deny, for every agent, the main thread included, by the grammar that denies `o2b brain pulse rename`, a shell command any segment of which runs `o2b brain pulse name` or `adopt`, or `o2b brain settings set` or `unset` of `pulse.project_names` or `pulse.project_order` under any spelling the settings command accepts for them (with or without `brain.`, with white space around), with a reason naming `brain_pulse`.

#### Scenario: The owner's naming and adoption from a shell
- **WHEN** the hook receives a `Bash` call without `agent_id` whose command is `cd repo && o2b brain pulse name my-app "My App"`, a `Bash` call `o2b brain pulse adopt zz q`, and a `shell` call with the array `["bash", "-lc", "o2b brain pulse adopt zz q"]`
- **THEN** it prints a deny decision for each, whose reason names `brain_pulse`, and the same calls written for a Windows shell are denied too

#### Scenario: A wrapper and a multi-line command
- **WHEN** the hook receives `Bash` calls whose commands are `bash -lc 'o2b brain pulse name my-app Shop'`, `env -i o2b brain pulse adopt zz q`, and `cd repo`, a newline and `o2b brain pulse name my-app Shop`
- **THEN** it prints a deny decision for each

#### Scenario: The settings command on a pulse setting, under every spelling
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain settings set pulse.project_names "my-app My App"`, `o2b brain settings set brain.pulse.project_names "my-app My App"`, `o2b brain settings set " pulse.project_names " x`, `o2b brain settings unset pulse.project_names`, `o2b brain settings set pulse.project_order 01J` and `o2b brain settings unset brain.pulse.project_order`
- **THEN** it prints a deny decision for each, and the same calls in an array and for a Windows shell are denied too

#### Scenario: The settings command elsewhere
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain settings set pulse.language en`, `o2b brain settings get pulse.project_names` and `o2b brain settings list`
- **THEN** it prints no decision for any of them

#### Scenario: The verb named as data
- **WHEN** the hook receives a `Bash` call whose command is `cat <<< 'o2b brain pulse name my-app My App'`
- **THEN** it passes with no output

### Requirement: The hook reads every word as Bash passes it

The hook SHALL read each word as Bash passes it, an ANSI-C string cut at the first NUL it decodes to, and a word the shell computes or reads by the locale SHALL be read in every way it may expand where the verb's words stand: a word its literal start allows, no word, several words after the binary written out, and for a program word each launcher the grammar lists with its own flags.

#### Scenario: A word cut at a NUL, and a word the shell computes
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain pulse $'adopt\0x' zz q` and `C=name; o2b brain pulse $C my-app Shop`
- **THEN** it prints a deny decision for each

#### Scenario: A word that expands to nothing, and a computed launcher
- **WHEN** the hook receives `Bash` calls whose commands are `unset X; o2b $X brain pulse adopt zz q`, `unset X; o2b $X brain settings unset pulse.project_names` and `L=command; "$L" -- o2b brain pulse adopt zz q`
- **THEN** it prints a deny decision for each

#### Scenario: An ordinary command with a computed argument
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain pulse list --project "$P"`, `o2b brain settings set recall.k "$K"` and `o2b brain settings set --vault="$PWD" pulse.language en`
- **THEN** it prints no decision for any of them

### Requirement: The hook's guarantee is stated for what it sees

The documentation of the hook SHALL state that its denial holds only for the forms its grammar sees on a host whose pre-tool hook runs, and SHALL name what it does not see: a script file, an alias or a shell function, the binary with more words in one variable or expansion, a launcher the grammar does not list, a script read from a pipe or a redirected file, and every call on a host whose pre-tool hook does not run.

#### Scenario: A command held in a variable
- **WHEN** the hook receives a `Bash` call whose command is `C="o2b brain pulse name my-app Shop"; $C`
- **THEN** it prints no decision, and the documentation names this form among the paths the hook does not see
