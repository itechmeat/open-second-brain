# pulse-board Specification Delta

## ADDED Requirements

### Requirement: A project has a display name the owner sets

The display name of a project SHALL be an entry of the shared setting `pulse.project_names` in the `settings` stream of `shared`: a list of entries `<key><one ASCII space><name>`, split at the first ASCII space, where `<key>` SHALL be a group key by the board's key rule (`isGroupKey`) and `<name>` SHALL pass the rule of a name. The setting SHALL fold per entry, one slot per key; a whole-list value SHALL hold 1 to 64 entries, each key at most once.

#### Scenario: The owner names a project
- **WHEN** the owner sets the display name `My App` for the project of key `my-app`
- **THEN** the setting holds the entry `my-app My App`, and every human reader shows `My App` for the project

#### Scenario: A key in another script and a name of several words
- **WHEN** the owner sets a display name of three words in letters outside the Latin script ("Main project 2" in the user's language) for the project whose key is a word in that script followed by `-1` ("project-1" in the user's language)
- **THEN** the entry is that key, one ASCII space and that name, its key is that key and its name is that name of three words

#### Scenario: A whole list of the wrong shape
- **WHEN** the owner sets the setting with `o2b brain settings set` to a string, to a list of 65 entries, to a list that names one key twice, or to a list with the entry `My-App Shop`, `my_app Shop` or `my-app` alone
- **THEN** the write is refused `invalid_setting_value` and nothing is written

#### Scenario: An older release
- **WHEN** a machine on 2.2.0 or 2.3.0 folds a store that holds `pulse.project_names`
- **THEN** a whole-list value is kept as a plain value, an entry record is listed rejected, and every reader on that machine shows what it showed before

### Requirement: Names set on two machines are both kept

A name SHALL be written as one entry record of its key. Names of different projects written on two machines before they sync SHALL both hold after the sync; two names of one project SHALL resolve on every machine to the name of the record the setting's register ranks last; a clear of one project's name SHALL leave every other name.

#### Scenario: Two names at once on two machines
- **WHEN** one machine names `my-app` `My App` and another names `site` `Site` before they sync, and the shards are exchanged
- **THEN** both machines show `My App` and `Site`

#### Scenario: One project named on two machines
- **WHEN** two machines name `my-app` `My App` and `Shop` before they sync
- **THEN** after the exchange both machines show the same one of the two names

#### Scenario: Clearing one of two names
- **WHEN** `my-app` is named `My App` and `site` is named `Site`, and the owner clears the name of `my-app`
- **THEN** `my-app` is shown by its key and `site` is still shown as `Site`

### Requirement: A display name is never an address

No subcommand of `o2b brain pulse` and no change of `brain_pulse` SHALL resolve a project by its display name: `rename`, `order` and `checkpoint --project` SHALL take what they take without a name, and `name` and `adopt` SHALL take a project as `order` does. A display name SHALL NOT have to be unique and MAY equal any word; no collision rule SHALL apply at the write, in the fold or after a sync.

#### Scenario: Two projects of one name
- **WHEN** the owner names both `my-app` and `site` `My App`
- **THEN** both names are set, and every reader shows two groups, each with its own letters and tokens

#### Scenario: A name equal to an address
- **WHEN** project `site` is named `outside`, project `my-app` holds the letters `ma` and project `site` is named `ma`, and the owner runs `o2b brain pulse adopt zz outside`, then `checkpoint "release 3" --project ma`
- **THEN** the adoption binds `zz` to "Outside projects", and the checkpoint is declared for `my-app`; neither reaches `site`

#### Scenario: A word that is only a name
- **WHEN** `my-app` is named `My App`, no project holds those letters, that folder name or that id, and the owner runs `o2b brain pulse checkpoint "release 3" --project "My App"`
- **THEN** the command exits 1 with reason `invalid` naming `--project`, and nothing is written

### Requirement: A display name is one visible line of bounded length

A name SHALL hold no line break of the board's one-line rule, no control character (U+0000 to U+001F, U+007F to U+009F) and no bidirectional control (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069). It SHALL have no white space at either end, SHALL hold at least one letter, number, punctuation mark or symbol, and SHALL be at most 64 code points, at most 16 of them combining marks.

#### Scenario: The bounds
- **WHEN** the owner sets names of 1 and of 64 code points, a name with 16 combining marks, a name of 65 code points and a name with 17 combining marks
- **THEN** the first three are set and the last two are refused with nothing written

#### Scenario: Characters that are refused
- **WHEN** the owner sets a name that holds a character of the one-line rule (each one in turn), a tab, U+0085, U+061C, U+200E, U+200F, U+202E or U+2067
- **THEN** each write is refused naming the rule, and nothing is written

#### Scenario: Nothing visible
- **WHEN** the owner sets the name `"   "`, a name of two U+200B, or a name of one combining mark alone
- **THEN** each write is refused, the first because nothing is left after trimming, and nothing is written

### Requirement: A name that breaks the rule is never shown

The command and the relay SHALL trim white space at both ends of a name once before the check, so no record holds a padded name. A record whose name breaks the rule SHALL be rejected by the fold, its slot SHALL keep what it held before, and the readers SHALL show what they show without that record.

#### Scenario: A bad record that arrives by sync
- **WHEN** `my-app` is shown as `My App` and a synced entry record names it with a line break inside
- **THEN** the fold lists the record rejected, and every reader still shows `My App`; without an earlier name every reader shows what it shows today

### Requirement: A display name changes no key, letters or token

The project record's `name`, the key, the letters and the tokens SHALL NOT change by a display name, and `rename` SHALL stay the only change of letters.

#### Scenario: The record is untouched
- **WHEN** the display name `My App` is set for the project of key `my-app`
- **THEN** the project record is unchanged, its letters are unchanged, and its items keep their tokens

### Requirement: Only the owner writes the two pulse settings

`pulse.project_names` and `pulse.project_order` SHALL be the owner's: `brain_settings` SHALL refuse either `operator_only_setting`; the settings fold SHALL reject every record of either key (a set, a seed, an unset, an entry) whose authority is not `human`; the write gate SHALL deny their shell forms as `pulse-session` states. The owner's paths SHALL be `o2b brain pulse name`, the relayed `name` change, and the settings command from the owner's own terminal.

#### Scenario: An agent sets it through the settings tool
- **WHEN** an agent sets `pulse.project_names` or `brain.pulse.project_names` through `brain_settings`
- **THEN** the write is refused `operator_only_setting` and nothing is written

#### Scenario: A record of agent authority arrives by sync
- **WHEN** a `setting-set` and a `setting-entry` record of `pulse.project_names`, and a `setting-set` of `pulse.project_order`, each with authority `agent`, arrive from another device
- **THEN** the fold lists all three rejected, and the names and the order in force are unchanged

#### Scenario: The relayed record
- **WHEN** an agent relays the owner's naming of its own project through `brain_pulse` and the owner's words are found
- **THEN** the entry record the handler appends carries human authority and the agent's name

### Requirement: The owner's guarantee is claimed for the enforced paths only

The documentation SHALL claim that only the owner writes the two pulse settings for the enforced paths alone (`brain_settings`, the fold, the relay's quote check, and the gate on a host whose pre-tool hook runs), and SHALL name what the gate does not see: a script file, an alias or a shell function, the binary with more words in one variable or expansion, an unlisted launcher, a script read from a pipe or a redirected file, and every call on a host whose pre-tool hook does not run.

#### Scenario: The documentation of the setting
- **WHEN** a reader looks up `pulse.project_names` in the command reference and the store format document
- **THEN** both name the enforced paths and the paths the gate does not see, and claim nothing for the latter

### Requirement: A display name never lands in the private partition

A name that holds a `<private>` region or `***PRIVATE***` SHALL be refused before any record is built, naming `name`; a write whose operation privacy verdict is private SHALL be refused before the append. No record of `pulse.project_names` SHALL be written to the `private` partition.

#### Scenario: A private region
- **WHEN** the owner runs `o2b brain pulse name my-app "<private>x</private> App"`, or an agent relays that name
- **THEN** the write is refused naming `name`, and neither partition holds a new record

#### Scenario: A private verdict
- **WHEN** the operation privacy verdict over a name is private on a machine that holds the `private` partition
- **THEN** the write is refused `private_setting_value`, and the `private` partition holds no settings record

### Requirement: The board's writers of the name read it whole and change one entry

The command `name` and the relayed change SHALL hold the board's write lock while they read and append, SHALL read the `pulse` and `settings` streams whole or refuse `incomplete-read`, SHALL refuse `other-store` when the settings path names another store than the one the board was read from, and SHALL append one entry record of the one project with human authority. A name equal to the one in force, and a clear of a project with no name, SHALL write nothing.

#### Scenario: An unreadable shard
- **WHEN** a shard of the `settings` stream, or of the `pulse` stream, cannot be read and the owner runs `o2b brain pulse name my-app "My App"`
- **THEN** the command exits 1 with `incomplete-read`, and nothing is written

#### Scenario: Two stores
- **WHEN** the machine config names a store other than the one the command read the board from
- **THEN** the command exits 1 with `other-store`, and neither store holds a new record

#### Scenario: Two names at once on one machine
- **WHEN** two processes of one machine name `my-app` and `site` at the same moment
- **THEN** both names hold, and each process appended one entry record

### Requirement: Every human reader shows the display name

Wherever a human reader prints a project (the Markdown heading, the web page's chip, card title and notification title, the text listing's group line and item label, the session block's header, the prompt hook's lines), it SHALL print the display name when one is set and what it prints today when none is; an old 2.2.0 group and "Outside projects" SHALL print as today. Nothing SHALL sort, place or count by the name.

#### Scenario: The listing
- **WHEN** `My App` is set for `my-app` and the owner runs `o2b brain pulse`
- **THEN** the group's line reads `My App`, its items read `project My App`, the other groups print as before, and the groups come in the same order as without the name

#### Scenario: Sorting by name
- **WHEN** `Aardvark` is set for the last project of the board and no order is set
- **THEN** the project stays last on every reader

### Requirement: Every program-facing output keeps its fields and gains one

Every output a program reads SHALL keep each field it has without a name, with the same value, and SHALL gain one: `display_name` in the snapshot group and the board JSON of the web page, and `project_name` beside every `project` of the tool's read and write answers, `o2b brain pulse --json` and the trigger payload. Each SHALL be the display name in force, or `null` when none is set, for an old group and for "Outside projects".

#### Scenario: The tool's answer
- **WHEN** `My App` is set for `my-app` and an agent reads the board with `scope` `all`
- **THEN** the group of `my-app` holds `project` `my-app` and `project_name` `My App`, each of its items the same pair, and a group without a name holds `project_name` `null`

#### Scenario: The board JSON keeps its name
- **WHEN** the project of key `my-app` was first written from the folder `My-App` and is named `Shop`
- **THEN** its group in the board JSON holds `name` `My-App`, as without the display name, and `display_name` `Shop`

#### Scenario: The command's JSON listing
- **WHEN** `My App` is set for `my-app` and the owner runs `o2b brain pulse --json`
- **THEN** every group and item that carries `project` carries `project_name` beside it, and no other field differs from the listing without the name

### Requirement: Every reader renders a stored name defensively

Each human reader SHALL pass a display name it reads from the snapshot through one rule before it prints it: every line break of the board's rule collapsed to one space, every control and bidirectional character of the rule of a name removed, and today's label printed when no letter, number, punctuation mark or symbol is left; then the reader's own escaping SHALL apply.

#### Scenario: A hostile snapshot
- **WHEN** a snapshot on disk carries for one group a `display_name` with `[x](http://e)`, `<b>`, each character of the one-line rule in turn and U+202E
- **THEN** the Markdown page shows it on one line as literal text with no link and no tag in a CommonMark render, the web page shows it in a text node, and the listing, the session block and the prompt hook print it on one line without U+202E

#### Scenario: Nothing visible left
- **WHEN** a snapshot on disk carries a `display_name` of two U+200E
- **THEN** every human reader prints the group's label of today

### Requirement: The owner names a project from a terminal

`o2b brain pulse name <project> <name>` SHALL set the display name of the project the word names, resolved as `order` resolves it, and `name <project> --clear` SHALL remove it, each writing as "The board's writers of the name read it whole and change one entry" states, waking the watch service and printing one line in the board language. `name` SHALL be a writing subcommand of the verb.

#### Scenario: The command sets the name
- **WHEN** the owner runs `o2b brain pulse name my-app "  My App  "`
- **THEN** the entry is `my-app My App` (the name trimmed once), every human reader shows `My App` on the next read, and the command prints one line saying the project is shown as `My App`

#### Scenario: The command clears the name
- **WHEN** `my-app` is named and the owner runs `o2b brain pulse name my-app --clear`
- **THEN** the entry of `my-app` is removed, every reader shows the key again, and the command prints a line saying so

#### Scenario: JSON
- **WHEN** the owner runs `o2b brain pulse name my-app "My App" --json`
- **THEN** standard output is one JSON document `{ status, key, letters, name, language }`, with `name` `null` after a clear

#### Scenario: Refusals of the command
- **WHEN** the owner runs `name nosuch X` (`unknown-project`), `name q Elsewhere`, `name outside Elsewhere` or `name zz Elsewhere` for an old group `zz` (`not-a-project`), or `name my-app` with a name of 65 code points (`invalid-name`), or `name my-app "My App"` while another process holds the board's write lock past the command's wait (`busy`)
- **THEN** each exits 1 with its reason, and nothing is written

#### Scenario: Both a name and clear
- **WHEN** the owner runs `o2b brain pulse name my-app "My App" --clear`, or `o2b brain pulse name my-app`
- **THEN** the command exits 2 with the usage line, and nothing is written

### Requirement: An agent may relay the owner's naming of its own project

`brain_pulse` with `op` `write` SHALL take a change `{ "action": "name", "name", "quote" }` for the caller's own project, with `name` 1 to 64 code points after trimming and `quote` 1 to 400 characters. The change SHALL name no project and SHALL have no clear: a clear is the owner's command only. A caller in "Outside projects" SHALL be refused `invalid` naming `name`; a subagent and a child session SHALL be refused as for every write.

#### Scenario: From outside every project
- **WHEN** a session in a folder with no project writes a `name` change
- **THEN** it is refused `invalid` naming `name`, and nothing is written

#### Scenario: A project or a clear in the change
- **WHEN** an agent writes a `name` change with a property `project`, or one with a property `clear`
- **THEN** the call fails as invalid parameters and nothing is read or written

#### Scenario: The same name as in force
- **WHEN** the project is shown as `My App` and the agent relays `My App` again
- **THEN** the change answers `already_recorded` and nothing is written


### Requirement: Several name changes of one call are planned against the staged name

Several `name` changes of one call SHALL each be planned against the name the earlier ones of the call staged: the last one recorded, else the name in force. A change equal to it SHALL answer `already_recorded` and write nothing; every other passed change SHALL answer `recorded` and append its own entry record, in call order, so the last change recorded is the name that holds.

#### Scenario: Several name changes in one call
- **WHEN** the project is shown as `My App` and one call relays `Shop`, then `My App`
- **THEN** both changes answer `recorded`, an entry record of `Shop` and one of `My App` are appended in that order, and the project is shown as `My App`

#### Scenario: A name an earlier change of the call staged
- **WHEN** the project is shown as `My App` and one call relays `Shop` twice
- **THEN** the first change answers `recorded`, the second `already_recorded`, one entry record is appended, and the project is shown as `Shop`

### Requirement: A relayed name needs the owner's own words that hold it

The quote of a `name` change SHALL stand in an owner's own turn of the calling session, as the task board's check of a relayed request finds it, and the trimmed name SHALL stand verbatim (NFC only) in the quote and in that turn; otherwise the change SHALL be refused `invalid` naming `quote`. A name that then breaks the rule of a name or holds a private region SHALL be refused `invalid` naming `name`. A name the owner said earlier in the session MAY be relayed at a later moment.

#### Scenario: The owner's words are found
- **WHEN** the owner wrote `call this project My App from now on` in the session, and the agent writes the change `name` with `name` `My App` and that quote
- **THEN** the change is `recorded` and the project is shown as `My App`

#### Scenario: The quote is not the owner's
- **WHEN** an agent writes a `name` change whose `quote` stands in none of the owner's turns, or whose session log cannot be read
- **THEN** the change is refused `invalid` naming `quote`, and nothing is written

#### Scenario: The quote does not hold the name
- **WHEN** the owner wrote `call this project My App from now on`, and the agent relays the name `Shop` with that quote
- **THEN** the change is refused `invalid` naming `quote`, and nothing is written

#### Scenario: A name the owner did not type
- **WHEN** the owner wrote `call this project My App`, and the agent relays `[My App](https://pulse.example.org)`, `**My App**`, `` `My App` `` or `My  App` with a quote that holds it
- **THEN** the change is refused `invalid` naming `quote`, and nothing is written

#### Scenario: A name said earlier in the session
- **WHEN** the owner said `call this project My App` early in the session, later set `Shop` with the command, and the agent then relays `My App` with the early quote
- **THEN** the change is `recorded` and the project is shown as `My App`

### Requirement: A relayed rename needs the owner's own words that hold the letters

The letters of a relayed `rename` change SHALL stand as a word of their own in its quote and in the owner's turn the quote stands in, as the owner typed them; otherwise the change SHALL be refused `invalid` naming `quote`, and nothing SHALL be written.

#### Scenario: A quote of the owner's without the letters
- **WHEN** the owner wrote `Please change the golden fish letters to fx`, and the agent relays the letters `fx` with the quote `change the golden fish letters`, or the letters `ol` with the quote `Please change the golden`
- **THEN** the change is refused `invalid` naming `quote`, and nothing is written

### Requirement: The relayed name is recorded after the board records

A passed `name` change SHALL be answered `recorded`, and after the board records of the call the handler SHALL append one entry record for each recorded change, in call order, under the write lock it holds. When that append fails, the answer SHALL carry `name_warning`, the board records SHALL stand, and the next `name` change SHALL set it. The tool SHALL read the calling session's log only when a `name` or a `rename` change is present.

#### Scenario: The setting record fails
- **WHEN** the board records of a call with a `name` change are written and the append of the entry record fails
- **THEN** the answer carries `name_warning` saying the name was not set, and the board records of the call stand

#### Scenario: The session log is read only when needed
- **WHEN** an agent writes changes with no `name` and no `rename` change, and then one with a `name` change
- **THEN** the session log is read for the second call only

### Requirement: A name already in force at the append keeps the rest of the batch

At the append, each name of the batch SHALL be judged again against the one the batch staged before it, else the name in force. A name already in force then (another device's entry arrived) SHALL answer `already_recorded` and append nothing, and the rest of the batch SHALL still be appended in call order.

#### Scenario: The first name of the batch arrives first
- **WHEN** one call relays `Shop`, then `My App`, and another device's entry `Shop` arrives before the append
- **THEN** the changes answer `already_recorded` and `recorded`, an entry record of `My App` is appended, and the project is shown as `My App`

### Requirement: A write never moves live 2.2.0 items into Outside projects silently

An agent's write of any shape (changes, work lines only, a close only) for which the first write's adoption would bind its folder's 2.2.0 key into "Outside projects" SHALL be refused whole before any record is built, `invalid` naming `adoption`, while an item raised under 2.2.0 with that key is `open` or `answered` as the fold resolves it then, whether the fold shows it in the old group or under a project of the same key. A read and the owner's commands SHALL never be refused.

#### Scenario: Live items and a write of any shape
- **WHEN** the 2.2.0 group `zz` holds two open items and one answered, and an agent in a folder with no project whose key is `zz` writes a raise, a line and a close in one call, then work lines only, then a close only
- **THEN** each call is refused `invalid` naming `adoption`, no record of any stream is appended (no `pulse-adopt`, no language seed), and the group `zz` is still shown after the projects

#### Scenario: Live items under a project of the same key
- **WHEN** the 2.2.0 items of key `my-app`, one of them open, show under project `my-app`, and an agent in an outside folder whose key is `my-app` writes
- **THEN** the write is refused `invalid` naming `adoption`, and the items stay under `my-app`

#### Scenario: A group with closed items only
- **WHEN** the 2.2.0 group `zz` holds one item closed a day ago and the agent in that folder raises an item
- **THEN** the write goes through, `pulse-adopt` `{ old_key: zz, outside: true }` is written, and the raised item is in "Outside projects"

#### Scenario: The owner allowed it
- **WHEN** the owner ran `o2b brain pulse adopt zz q` and the agent in that folder raises an item
- **THEN** the write goes through into "Outside projects" with no adoption record of the call

#### Scenario: A folder that resolves to a project
- **WHEN** an agent in a folder associated to the vault whose key is `zz` raises an item
- **THEN** the group `zz` is adopted into that project as before this change, with no refusal

#### Scenario: The verb
- **WHEN** the owner runs `o2b brain pulse done 1` for an item of the unadopted group `zz`
- **THEN** the verb writes the close and appends no adoption record

### Requirement: A board write appends to the store it read

Every record of a board write (the adoption, the work lines and changes, the language seed, the relayed names) and the end record of a session SHALL be appended to the store the board was read from and checked against, never to a store the configuration names by the time of the append.

#### Scenario: The configuration names another store while the write runs
- **WHEN** the store a write read holds only closed items of `zz`, and the configuration names another writable store holding open items of `zz` after the adoption was planned and before the append
- **THEN** the adoption, the raise and the language seed are appended to the store the write read, the other store gets no record, and its open items of `zz` stay in their old group

#### Scenario: The end of a session
- **WHEN** the configuration names another writable store after the session-end hook read the session's block and before it appends
- **THEN** the end record is appended to the store the block was read from, and the other store gets no record

### Requirement: A settings write appends to the store it read

A write of a shared setting through the settings writer (`o2b brain settings set` or `unset`, `brain_settings`, and every other caller that passes no store of its own) SHALL append its record to the store its settings were read from; when the configuration names another store by the time of the append, the write SHALL be refused with a message saying so, and no store SHALL get a record.

#### Scenario: The configuration names another store between the read and the append
- **WHEN** the owner runs `o2b brain settings unset pulse.project_names`, and the configuration names another writable store after the settings were read and before the append
- **THEN** the command fails saying the configuration now names another brain store, the names stay in force in the store read, and the other store gets no record

### Requirement: The refusal of a silent move names what would happen and what the owner can do

The refusal's message SHALL be in the board language, SHALL say that the first write from the folder would move the key's 2.2.0 items into "Outside projects" for good, SHALL name the key with its counts of open and answered items, SHALL say that nothing was written, and SHALL name `o2b brain pulse adopt <key> <project>` and `adopt <key> q`. The session block before the first write SHALL be as before this change.

#### Scenario: The text
- **WHEN** the refusal is answered on a board of language `en` for the key `zz` with two open and one answered item
- **THEN** the text says that the first write from this folder would move the 2.2.0 items of `zz` (2 open, 1 answered) into Outside projects for good, that nothing was written, and names `o2b brain pulse adopt zz <project>` and `adopt zz q`

#### Scenario: The same session reads
- **WHEN** the agent of the refused write reads the board with `brain_pulse` and lists it with `o2b brain pulse`
- **THEN** both answer, and the session block shows what it showed before the write

#### Scenario: A board in the user's language
- **WHEN** the board language is the user's language
- **THEN** the refusal holds the same facts in the user's language and no English fixed word

### Requirement: The owner binds a 2.2.0 key with adopt

`o2b brain pulse adopt <key> <project|q>` SHALL append one `pulse-adopt` record `{ old_key, project_id }`, or `{ old_key, outside: true }` for `q` or `outside`, with human authority, under the board's write lock. `<key>` SHALL be a 2.2.0 group key of the board that no adoption binds, whatever group its items show in now; the project SHALL be resolved as `order` resolves it. `adopt` SHALL be a writing subcommand of the verb.

#### Scenario: A mistaken group placed in the right project
- **WHEN** the board holds the unadopted group `zz` with two open items, and the owner runs `o2b brain pulse adopt zz my-app`
- **THEN** one `pulse-adopt` record `{ old_key: zz, project_id: <id of my-app>, authority: human }` is appended, and the command prints that group `zz` now belongs to the project with 2 items

#### Scenario: Allowed into the outside group
- **WHEN** the owner runs `o2b brain pulse adopt zz q`
- **THEN** the record is `{ old_key: zz, outside: true, authority: human }`

#### Scenario: A key whose items stand under a project of that key
- **WHEN** the 2.2.0 items of key `my-app` show under project `my-app`, and the owner runs `o2b brain pulse adopt my-app my-app`
- **THEN** the record binds `my-app` to that project, nothing moves on any reader, and a later write from an outside folder of key `my-app` has no adoption due

#### Scenario: JSON
- **WHEN** the owner runs `o2b brain pulse adopt zz q --json`
- **THEN** standard output is one JSON document `{ status, key, target, items, language }` with `target` `outside`

### Requirement: Adopt refuses what it cannot place

The command SHALL refuse, each with exit 1 and nothing written: `unknown-group` when no 2.2.0 record of the board names the key; `already-adopted` when an adoption binds the key already, naming the target; `unknown-project` when the target names no project; `incomplete-read` when a shard of the board cannot be read whole; `busy` when another process holds the board's write lock past the command's wait.

#### Scenario: An unknown key
- **WHEN** the owner runs `o2b brain pulse adopt nosuch my-app`
- **THEN** the command exits 1 with `unknown-group`, and nothing is written

#### Scenario: The board's lock is held
- **WHEN** another process holds the board's write lock past the command's wait, and the owner runs `o2b brain pulse adopt zz my-app`
- **THEN** the command exits 1 with `busy`, saying that another process holds the lock, and nothing is written

#### Scenario: An adopted key
- **WHEN** `zz` is bound to `my-app` already and the owner runs `o2b brain pulse adopt zz q`
- **THEN** the command exits 1 with `already-adopted` naming `my-app`, and nothing is written

#### Scenario: A target that does not exist
- **WHEN** the owner runs `o2b brain pulse adopt zz nosuch`
- **THEN** the command exits 1 with `unknown-project`, and nothing is written

#### Scenario: An incomplete read of the target
- **WHEN** the shard that holds the record of the target project cannot be read, and the owner runs `o2b brain pulse adopt zz my-app`
- **THEN** the command exits 1 with `incomplete-read`, and nothing is written

### Requirement: After adopt the readers show the key's items where the fold places them

After an adoption written by `adopt`, every reader SHALL show the key's items where the fold places an adopted key's items, with the tokens, former spellings and "was" trail the fold gives them, and the trigger SHALL report the changes its diff reports, by its rules of visibility and precedence. A machine on 2.3.0 SHALL read the record as any adoption; a machine on 2.2.0 SHALL skip it and keep the group under its label.

#### Scenario: Both pages
- **WHEN** the owner placed `zz` into `my-app`, named `My App`
- **THEN** the Markdown page, the web page and the listing show the items of `zz` under `My App`, and no heading `zz`

#### Scenario: The concrete case
- **WHEN** an agent raised two items by mistake in a folder with no project (group `zz`), raised both again in `my-app`, and the owner runs `adopt zz my-app`
- **THEN** the four items stand together under `my-app`; the duplicate pair is withdrawn from the owner's terminal or by an agent in a session of `my-app`, while the same withdraw from a session of the mistaken folder is refused `other-project`; the next write from the mistaken folder finds nothing due and lands in "Outside projects"

## MODIFIED Requirements

### Requirement: A 2.2.0 group is adopted by the first write from its folder

A 2.2.0 group carries only a key made from a folder name and SHALL be adopted, never classified: the first write after the update from a folder whose 2.2.0 key equals the group's key SHALL append an adoption binding the key, and so its items, to what that folder resolves to now (a project, or "Outside projects"), unless "A write never moves live 2.2.0 items into Outside projects silently" refuses it. Of two adoptions of one key into different targets, the first in record order SHALL hold and the other SHALL be rejected.

#### Scenario: Two 2.2.0 groups adopted (A15)
- **WHEN** a store holds a 2.2.0 group named after a plain folder, whose items are all closed, and one named after a repository, and after the update a write is made from each folder
- **THEN** the first group's items are under "Outside projects" and the second group's under its project, each with its 2.2.0 numbers

#### Scenario: A group nobody wrote from
- **WHEN** a 2.2.0 group's folder has seen no write since the update
- **THEN** the group is shown under its old label after the projects and before "Outside projects" until it is adopted or its items leave by retention, and the owner is asked nothing

#### Scenario: Two adoptions of one key
- **WHEN** two machines adopt one key into different targets before they sync
- **THEN** the first in record order holds and the other is listed rejected

### Requirement: No caller names a project, an agent, a device or a session

No `brain_pulse` argument, at any level, SHALL name a project, an agent, a device or a session, except `owner_language` of a write, the letters and quote of a `rename`, the display name and quote of a `name`, and the item id of an `answer` of a listed choice. No verb argument SHALL set a record's agent, device or session or move an item to another project, except `adopt`, which binds a 2.2.0 key as the first write from its folder would.

#### Scenario: A caller-supplied project is refused
- **WHEN** an agent calls `brain_pulse` with a property `project`
- **THEN** the call fails as invalid parameters

#### Scenario: A project nested in a change is refused
- **WHEN** an agent writes `changes` `[{ "action": "raise", "project": "beta", "kind": "notice", "summary": "x" }]`
- **THEN** the call fails as invalid parameters and nothing is read or written

#### Scenario: A project nested in a name change is refused
- **WHEN** an agent writes `changes` `[{ "action": "name", "project": "my-app", "name": "My App", "quote": "call this project My App" }]`
- **THEN** the call fails as invalid parameters and nothing is read or written
