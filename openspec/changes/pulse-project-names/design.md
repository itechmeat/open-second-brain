# Design

## Context

See `proposal.md` (Why). The facts below bind the approach; each was checked against this tree (2.3.0 with the changes `pulse-repair` and `pulse-project-order` in progress). Line numbers are those of this tree and move as the other changes land; the function names do not.

1. **Project identity.** A project is named and keyed at its first write from its folder (`projectOfFolder`, `src/core/pulse/identity.ts`). `projectIdOf` (`src/core/pulse/tokens.ts:62-80`) reuses the folded project of the key and mints a record only for a key the board does not hold. The key is the folder name under the scoped-rule key rule (`scopedRuleKey`, `src/core/brain/scoped-rule-key.ts:22-26`: NFC, lower case, every run of characters that are not a Unicode letter, combining mark or digit to one `-`, at most 64 UTF-16 code units); `isGroupKey` (`src/core/pulse/records.ts:87-89`) is the test that a string is such a key. The fold keys a project by its key (`PulseFold.projects`), and maps every id a project record carried to one canonical id (`PulseFold.projectIds`, `src/core/pulse/fold.ts:392-397`): two machines that minted two ids for one key before they synced fold to one project. `rename` changes the letters only.
2. **Where a project is printed today.** The Markdown heading is `## <key>` through the literal renderer (`src/core/view/pulse-page.ts:276`). The listing prints `group.project` and the item's `project` (`src/cli/brain/verbs/pulse.ts:358, 388`). The session block's header and the prompt hook's lines go through `pulseGroupLabel` (`src/core/pulse/i18n.ts:660`; `session-block.ts:100`; `reply.ts:224, 350, 360`). The board JSON of the web page carries `name` = the project record's frozen folder name, else the key (`group.name ?? group.project`, `src/core/pulse/web-board.ts:115`), and the fixed English name for "Outside projects"; the page's chip and card title print it as text, and the browser notification's title takes it (`src/core/pulse/web-notify.ts:78, 122`). The tool's read answer carries `project` = the key (`src/core/pulse/read.ts:94, 185`). The snapshot group carries `name` = the frozen folder name (`src/core/pulse/snapshot.ts:506`). A trigger change and a line change carry `project` = the key (`snapshot.ts:701-740`).
3. **Shared settings.** A setting value is a scalar or a list of scalars. A store-native setting may be operator-only, and `brain_settings` refuses it to an agent (`operator_only_setting`). The settings fold already folds a list setting per entry: a `setting-entry` record adds or removes one entry, each entry slot is its own register, so two devices that each change one entry keep both changes (`src/core/store/fold-setting-lists.ts`); today only the `brain.schema.*` keys take entry records (`isListSettingKey`). The settings commit (`storeCommit`, `src/core/brain/policy/settings-store-commit.ts`) appends set, unset and entry records as one operation and refuses a value that the operation's privacy verdict would route to `private` (`private_setting_value`). The store-mode settings write takes no lock of its own: it folds, then appends. A human settings write goes on while a settings shard cannot be read (`refuseUnseen`, `settings-write.ts:186`).
4. **The order's fixes in the tree.** The fold rejects a record of `pulse.project_order` that does not carry human authority (`rejection`, `src/core/store/fold-settings.ts`), with the key taken from `src/core/store/constants.ts`, a module with no import. The gate denies `o2b brain settings set` and `unset` of `pulse.project_order` and `brain.pulse.project_order` (`OWNER_SETTING_NAMES`, `hooks/lib/detect.ts:255`). The order's writer reads the board whole (`incomplete` otherwise), checks that the settings path writes to the store the board was read from (`settingsWriteTo`, `src/core/pulse/project-order.ts`; `other-store` otherwise) and writes through the settings path. The snapshot carries the order as an optional `project_order`; nothing tells a snapshot built by a release that did not apply the order from one built while no order was set.
5. **An import cycle to avoid.** `src/core/brain/policy/settings-names.ts` imports `SETTING_RULES` from `src/core/store/fold-settings.ts` and evaluates the fold's rules while it initializes (`boardSettings`), so the fold cannot take metadata from `STORE_NATIVE_SETTINGS` without a cycle.
6. **The adoption.** `adoptionDue` (`src/core/pulse/handler.ts:666-681`) runs for every agent's write before its lines and changes are planned (`handler.ts:475`): a folder whose 2.2.0 key is in `legacyKeys` with no adoption gets a `pulse-adopt`, into "Outside projects" when the folder resolves to no project. The first adoption of a key in record order holds (`fold.ts:1214-1245`). `#resolveLegacy` (`fold.ts:731-738`) places the 2.2.0 items of a key under the adoption's target, else under the project of the same key, else in the group of kind `old`. So the items that a write from an outside folder would move can stand under a project, not only in an old group. An adopted item keeps the token the fold gives it, which can be a repaired spelling with a timed "was" trail (`fold.ts:1418-1445`).
7. **The trigger's diff.** One change per item of the new snapshot, by the first op that holds (`itemOp`, `snapshot.ts:585`; the loop at `snapshot.ts:701`), and an `archived` change for an item that left, with `id` `null` when a retention or a checkpoint took it off with no record (`snapshot.ts:742-770`).
8. **The cheap check.** `unchanged` (`snapshot.ts:831`) keeps the snapshot on disk while the stamps of the board and settings shards are unchanged; a snapshot of schema 2 that lacks an optional field passes it, and `readPulseSnapshot` accepts a field it does not know.
9. **The quote check.** `ownerQuoteProblem` (`src/core/pulse/rename.ts:131-156`) finds the quote in an owner's turn of the calling session and runs the task board's check on that turn; it does not compare the quote with the value the change asks for. The tool reads the transcript only for a write that carries a `rename` (`src/mcp/brain/pulse-tools.ts:254`).
10. **What the gate cannot see** (`hooks/lib/detect.ts:227-233`): a script file that runs the verb, an alias or a shell function, the binary held together with more words of the command in one variable or expansion, a launcher not listed, a shell that reads its script from a pipe or a redirected file; and nothing at all on a host whose pre-tool hook does not run.
11. **Cross-project changes.** An agent's change of another project's item is refused `other-project` (`src/core/pulse/outcomes.ts:508`).
12. **Text.** The board's one rule of a line break is `PULSE_LINE_BREAK_RE`, and `pulseOneLine` collapses a run of them (`src/core/pulse/constants.ts:208-213`). A board text with a `<private>` region or `***PRIVATE***` is refused naming its field (`src/core/pulse/text-shape.ts:127`).

## Goals / Non-Goals

Goals: a display name the owner sets once and every reader shows on every machine; no agent path to the setting without the owner's word on every path that can be enforced, and a plain statement of the paths that cannot; no silent one-way move of live items into "Outside projects"; a command that places a mistaken 2.2.0 group.

Non-goals: changing the key, the letters, the tokens or the project record; addressing a project by its name; a name for "Outside projects"; sorting by name; binding a folder to a project; merging or retiring a project; a session-block line for a pending adoption; changing which items the trigger reports, their tokens or the archival contract.

## Decisions

### D1. The setting `pulse.project_names`

A store-native shared setting in the `settings` stream of `shared`. Its value is a list of entries; an entry is `<key><one ASCII space><name>`, split at the first ASCII space (U+0020). The part before it is the key and SHALL satisfy `isGroupKey`; the part after it is the name and SHALL pass the rule of D3. The key rule turns every space into `-`, so a key never holds an ASCII space and the split has one answer: an entry whose key is a word in letters outside the Latin script followed by `-1` ("project-1" in the user's language) and whose name is three words in that script ("Main project 2" in the user's language) is that key and that name; a key with combining marks splits the same way.

The setting folds per entry, through the fold that the `brain.schema.*` lists use (fact 3), with one slot per key: the slot of an entry is its key. A `setting-entry` record with `present: true` and `<key> <name>` sets one project's name; one with `present: false` and the entry `<key>` removes it. A whole-list `setting-set` (the owner's `o2b brain settings set`) holds 1 to 64 entries, each key at most once, and offers every slot as a whole list does today. So a key has at most one name by construction, and two machines that name two projects before they sync keep both names. Places: `isListSettingKey` and `settingEntrySlot` (`fold-setting-lists.ts`) take this key with its own slot rule; `settingEntryRejection` and `listValueRejection` apply the entry rule to it.

Why the key and not the id: the key is the fold's identity of a project, every reader names a project by it today, and one project can carry two ids (fact 1), so an entry keyed by id would have to be found through the alias map. Why a list of strings: a setting value is a scalar or a list of scalars, so a map can be read by no settings reader and typed on no `settings set` line. Why per entry: a whole-list register keeps only the later of two lists written at once on two machines, which loses a name; the per-entry fold that already exists keeps both.

### D2. A display name is cosmetic and never an address

No command resolves a project by its display name. `rename`, `order` and `checkpoint --project` take what they take today. The new `name` and `adopt` take a project by the verb's existing resolver (`orderedProject` of `pulse.ts`: `q` or `outside`, the current letters, the frozen folder name, an id), and `adopt` takes its first argument as a 2.2.0 key. So a name need not be unique and may equal anything another word names: `q`, `outside`, another project's letters, key or folder name, another project's display name. No collision rule exists at the write, in the fold or after a sync, and none is needed: two projects shown by one name stay two groups, each with its letters badge and its tokens.

Why: `adopt` is irreversible, and an irreversible command must never pick its target through free text. With names in the resolver, a project named `outside`, or named by another project's letters, could make `adopt zz outside` or `adopt zz ma` bind a group to the wrong target for good, and every write, sync and creation of a project would need a collision rule to prevent it. Keeping the name out of every address removes those rules instead of guarding them.

### D3. The rule of a name

A name SHALL:

1. hold no line break of `PULSE_LINE_BREAK_RE`;
2. hold no control character (`\p{Cc}`: U+0000 to U+001F, U+007F to U+009F);
3. hold no bidirectional control: U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069;
4. have no white space (`\p{White_Space}`) at either end, and hold at least one code point that is a letter, a number, a punctuation mark or a symbol (`\p{L}`, `\p{N}`, `\p{P}`, `\p{S}`), so it is neither empty nor invisible only (spaces, format characters such as U+200B, combining marks alone);
5. be at most 64 code points, of which at most 16 are combining marks (`\p{M}`).

The command and the relay trim white space at both ends once, then check; the record never holds a padded name. A record that breaks the rule is rejected by the fold (a write through the settings path is refused `invalid_setting_value`; a record that arrives by sync is listed rejected), so the slot keeps what it held before, and the readers show what they show without a name. Why 64 and 16: the chip, the card title and the 400-character block hold 64 code points; 16 marks hold the diacritics of every script and stacked tone marks, and stop a stack that overprints its neighbours.

Each reader also renders a stored name defensively (D6), so a name that reached a snapshot from a build that skipped the rule cannot break a line, reorder text or form markup.

### D4. Authority: the two pulse settings are the owner's

The scope is `pulse.project_names` and `pulse.project_order` as `pulse-project-order` defines it. Every other operator-only setting keeps its present rules.

1. **Metadata with no cycle.** `src/core/store/constants.ts` holds `PULSE_OWNER_SETTINGS`, a frozen set of the two keys. The fold's rule that rejects a record of another authority, written today for `pulse.project_order` alone (fact 4), takes its keys from that set and applies to every record kind of the settings stream: `setting-set`, a seed, `setting-unset` and `setting-entry`. `STORE_NATIVE_SETTINGS` marks both keys `operatorOnly`, so `brain_settings` refuses them `operator_only_setting`. Neither module imports the other's table (fact 5); one test holds the set and the `operatorOnly` marks in agreement.
2. **The gate.** `PULSE_WRITE_SUBCOMMANDS` gains `name` and `adopt`. `OWNER_SETTING_NAMES` gains `pulse.project_names` and `brain.pulse.project_names` and compares a word after trimming, so `o2b brain settings set` and `unset` of either key is denied under every spelling the settings command accepts (`resolveSettingName`: the key, with or without `brain.`, with white space around it). The reason text names `brain_pulse` and the owner's commands.
3. **What the gate cannot see.** On the paths of fact 10, and on every host whose pre-tool hook does not run (a host without hooks, hooks the host does not run or trust), an agent can run the owner's command from a shell, and the record carries human authority that no fold can tell from the owner's. The guarantee is therefore stated only for what is enforced: `brain_settings` refuses both keys; the fold rejects every record of them without human authority; `brain_pulse` writes a name only with the owner's own words (D8); the gate denies the shell forms it sees, on a host whose pre-tool hook runs. The instructions of every scope carry the rule for the rest.
4. **The private partition.** A shared setting is read from `shared` only. A name that holds a `<private>` region or `***PRIVATE***` is refused before any record is built (`invalid` naming `name`, the board's rule of fact 12). A write whose operation privacy verdict is private (the name names a private page, or the operation runs in a private scope) is refused by the settings commit before the append (`private_setting_value`, fact 3). So no name record lands in `private`, where no reader of the board looks.

### D5. The writers of the setting

The command `name` and the relayed change write the same way:

1. under the board's write lock (`pulse/write` in the device state directory, which the handler holds for every write; the store-mode settings write has no lock of its own, fact 3);
2. read the `pulse` stream and the `settings` stream whole; a shard of either that cannot be read refuses the write `incomplete-read`, whatever the authority, since the project of the key or the name in force may be in it;
3. check that the settings path writes to the store the board was read from (`settingsWriteTo`, the order writer's check); otherwise refuse `other-store`;
4. append one `setting-entry` record through the settings commit with human authority and the writer's agent name: `present: true` and `<key> <name>` for a name, `present: false` and `<key>` for a clear; then poke the wake channel.

A name equal to the one in force writes nothing (`already_recorded`), and so does a clear of a project with no name. Two processes of one machine serialize on the lock; two machines that name two projects keep both names after they sync, and two that name one project keep, on both, the name of the record the register ranks last (fact 3); a clear of one of two names leaves the other.

The settings verb writes a whole list, as for any list setting; it is the owner's, from the owner's terminal (D4), and the fold offers its entries per slot.

Every other append of the board goes to the store it was checked against in the same way, never through a second resolution of the configuration: a write's board records (the adoption of D9 among them), its language seed, and the end record of a session. The watch service's renumbers still resolve the configuration again; they are outside this change.

### D6. Every reader shows the name

**The snapshot** reads the setting where it reads the board language and the order (`readSettings`, `inMemory`) and gives each group `display_name`: the project's name when the setting holds a valid entry for its key, else `null` (a project without a name, an old group, "Outside projects"). A build that could not read the settings stream whole takes the names of the snapshot on disk by key, as it takes the order.

**One rule for program-facing outputs.** Every output a program reads keeps each field it has today, with the same value, and gains one: the snapshot group and the board JSON of the web page gain `display_name`; every place that names a project by `project` (the tool's read and write answers, `o2b brain pulse --json`, a change and a line change of the trigger payload) gains `project_name` beside it. Each is the display name in force, or `null` when none is set. The board JSON's `name` stays what it is (fact 2). The index of spellings does not change: the prompt hook takes a name from the snapshot it reads with the index.

**Human readers** print the display name in place of today's label, and today's label without one:

| Site | Today | With a name |
|---|---|---|
| Markdown heading (`pulse-page.ts:276`) | `## <key>` through the literal renderer | `## <name>` through the same renderer |
| Web chip and card title (`shell.html`) | the board JSON's `name`, as a text node | `display_name`, a text node with `dir="auto"`; the letters badge and the chip's anchor `g<n>` unchanged |
| Notification title (`web-notify.ts:78`) | the board JSON's `name` | `display_name` |
| Listing (`pulse.ts:358, 388`) | the key | the name |
| Session block header and prompt hook lines (`pulseGroupLabel`) | the key | the name |

`pulseGroupLabel` takes the display name when one is given, else the key, else the fixed name of "Outside projects". Nothing sorts, places or counts by name: the owner's order and the order of first appearance are unchanged.

The session block measures its text as it is printed, after the untrusted fence neutralises it (every tag-like `<` printed as `&lt;`), so a name or a summary full of tags cannot push it past its 400 characters. A label too long for the least block (the header, the replies line naming no item, the count of every item) is cut with the block's ellipsis, the longest prefix of code points that fits followed by `...`; the budget is never raised for a name.

**Defensive rendering.** Each human reader passes a stored display name through one function before it prints it: line breaks collapsed by `pulseOneLine`, the control and bidirectional characters of D3 removed, and today's label taken when no letter, number, punctuation mark or symbol is left; then the reader applies its own escaping (the literal renderer of the page, a text node on the web page). The function does not replace the write rule; it keeps a snapshot written by a build that skipped the rule from breaking a reader.

**Upgrade.** The snapshot gains `settings_applied`: the shared setting keys whose values the build applied, in this release `pulse.language`, `pulse.project_order` and `pulse.project_names`. The cheap check treats a snapshot whose `settings_applied` is absent or lacks a key the running release applies as changed, so the first entry point after the update rebuilds it once, also when no shard changed, and the stamps decide again after that. A build that could not read the settings stream whole writes the list of the snapshot on disk (empty without one); its settings shards are stamped as not settled already, so the next check rebuilds anyway.

A field and not a schema number: 2.3.0 reads a snapshot with a field it does not know as before, while it refuses a snapshot of another schema, so a schema number would make two releases on one machine (a session's hooks on one, the terminal on the other) rebuild each other's file at every entry point. One mechanism for both settings: the order has the same gap today (fact 4), and the field names its key too.

### D7. The command `name`

`o2b brain pulse name <project> <name>` sets the name; `name <project> --clear` removes it; `--json` prints `{ status, key, letters, name, language }`, with `name` `null` after a clear. `<project>` is resolved as D2 says. Refusals, each exit 1 and nothing written: `not-a-project` (`q`, `outside`, an old group: "Outside projects" and an old group keep their labels), `unknown-project`, `invalid-name` (naming the rule of D3 the name broke, or the private region of D4.4), `incomplete-read`, `other-store`, `busy` (another process holds the board's write lock past its wait), `private_setting_value`. A name and `--clear` together, or neither, is a usage error (exit 2). A child session is refused `child-session`, as every write of the verb. The answer is one line in the board language (`nameSet`, `nameCleared`), naming the project by its letters.

### D8. The relayed form

`brain_pulse` with `op` `write` takes a change `{ "action": "name", "name": "<name>", "quote": "<the owner's words>" }`. It names no project: the change is for the caller's own project, as a `rename` is. It has no clear: a clear is the owner's command only, never relayed. The handler checks it in this order: the shape (`name` 1 to 64 code points after trimming, `quote` 1 to `PULSE_QUOTE_MAX`); the caller's group ("Outside projects": `invalid` naming `name`; a subagent and a child session are refused as for every write); the quote, which SHALL stand in an owner's own turn of the calling session (`ownerQuoteProblem`) and the trimmed name SHALL stand verbatim (as a substring, both in NFC, no other normalization) in the quote and in that owner's turn as typed, since the quote check reads past Markdown, white space runs and quote variants, else `invalid` naming `quote`; the rule of D3 and the private region of D4.4 (`invalid` naming `name`). A name equal to the one in force answers `already_recorded`. Several `name` changes of one call are each planned against the name the earlier ones of the call staged (the last one recorded, else the name in force): a change equal to it answers `already_recorded` and stages nothing, any other passed change answers `recorded` and becomes the staged name. The tool reads the calling session's transcript when a `name` or a `rename` change is present.

After the board records of the call, the handler writes the names as D5 says, one entry record for each recorded change in call order and in one settings operation, so the last one recorded is the name that holds, under the write lock it already holds. Each name is judged again there against the one the batch staged before it, else the name in force: a name already in force then (another device's entry arrived since the plan) answers `already_recorded` and appends nothing, and the rest of the batch is still appended. When that append fails, the answer carries `name_warning`, the board records stand, and the next `name` change sets it. An `other-store` or a private verdict is known before any record is built and refuses the change instead.

What remains possible: an agent can relay a name the owner did say in this session at a later moment, for example after the owner set another name with the command, as long as the session's log still holds that turn. The owner sees the name on every reader and sets or clears it with the command. Binding the relay to a single use would need a record of every quote spent; the owner works through agents, and a name is cosmetic (D2), so the remainder is accepted.

### D9. The refusal of the silent move into "Outside projects"

**Condition.** An agent's write, of any shape (changes, lines only, a close only), for which `adoptionDue` would bind the caller's folder key into "Outside projects" (the folder resolves to no project, and its key is a 2.2.0 key that no adoption binds), while the fold holds at least one item raised under 2.2.0 with that key whose state is `open` or `answered`, wherever the fold shows it now: in the group of kind `old`, or under the project of the same key (fact 6). These are the live items the write would move.

**Effect.** The whole call is refused before any record is planned: the adoption, the lines, every change and the language seed. Code `invalid`, field `adoption`, the message `adoptionRefused(key, open, answered)` of the language table. English: `The first write from this folder would move the 2.2.0 items of zz (2 open, 1 answered) into Outside projects for good. Nothing was written. Ask the owner to run o2b brain pulse adopt zz <project> to place them, or adopt zz q to allow the move; then write again.` The table of the user's language holds the same facts.

**Not applied.** A read (`brain_pulse` read, the listing, `show`, the hooks, the pages). The owner's commands: the verb has no folder and writes with human authority, so `adoptionDue` owes nothing for it. A key whose items are all closed: adopted silently, as today. An adoption into a project: silent, as today (the approved scope is the move into "Outside projects").

**The owner's way out.** For an old group: `adopt zz <project>` or `adopt zz q`. For a key whose items stand under a project of the same key (the case where an outside folder carries the name of a project's folder): `adopt <key> <that project>` binds the key to the project that shows its items now, so nothing moves; the outside folder's next write then has nothing due and lands in "Outside projects". `adopt <key> q` allows the move.

The session block before the first write is as today, and nothing else of the 2.3.0 take-over changes (D4.3 and D7 of `pulse-repair`).

### D10. `o2b brain pulse adopt <key> <project|q>`

**Arguments.** `<key>` is a 2.2.0 group key the board holds (`legacyKeys`): the heading of an old group as the pages show it, or the key a refusal of D9 names. `<project>` is resolved as D2 says; `q` or `outside` allows the move into "Outside projects". `--json` prints `{ status, key, target, items, language }`, where `target` is the project's key or `outside` and `items` the count of the key's items on the board.

**Refusals**, each exit 1 and nothing written: `unknown-group` (no 2.2.0 record of the board names the key), `already-adopted` (naming the target it is bound to), `unknown-project` (the target names no project), `incomplete-read` (a shard of the board cannot be read whole: the target's record or an adoption may be in it), `busy` (the board's write lock is held past its wait). A child session: `child-session`.

**Record.** One `pulse-adopt` `{ old_key, project_id }` or `{ old_key, outside: true }` with human authority, appended under the board's write lock, with the wake channel poked. No new kind; a second adoption of the key resolves as today, the first in record order holds.

**After it.** Every reader shows the key's items where the fold places them, with the tokens the fold gives them, former spellings and the "was" trail included, and the trigger reports the changes its diff reports, by the same rules of visibility and precedence. This change adds `project_name` to those changes and nothing else; the archival contract is untouched.

**The concrete case.** An agent worked in a folder with no project and raised two items; 2.2.0 wrote them into the group of that folder's key, `zz`. Later the agent raised both again in project `my-app`, shown as "My App". The group `zz` is on the board with its two items open, after the projects.

1. The owner reads the board and sees `zz` with two open items, and My App with the same two raised again.
2. The owner runs `o2b brain pulse adopt zz my-app` (the project's folder name; its letters or its id name it too, its display name does not). The command prints `Group zz now belongs to My App (2 items).`, naming the target as the listing does.
3. Both pages show the two items under My App, by the tokens the fold gives them, beside the two raised again; the heading `zz` is gone.
4. The duplicate pair is withdrawn from the owner's terminal (`o2b brain pulse withdraw`) or by an agent in a session of `my-app`; an agent in the mistaken folder cannot, its change of another project's item is refused `other-project` (fact 11).
5. The next write from the mistaken folder finds nothing due (the key is adopted) and lands in "Outside projects", where that folder belongs.

### D11. Compatibility

| Behaviour | Machine on 2.2.0 | Machine on 2.3.0 |
|---|---|---|
| `pulse.project_names` set as a whole list | folds the unknown key as a plain value, keeps it, shows the key | the same |
| A `setting-entry` record of `pulse.project_names` | rejected as no list setting, listed rejected, nothing shown | the same |
| `display_name`, `settings_applied` in the snapshot | not read (its snapshot is of schema 1) | fields it does not know: ignored |
| `display_name` and `project_name` in the board JSON and the tool's answers | not present there | ignored |
| `project_name` in the trigger payload | its payload is of schema 1 | an unknown field; the changelog names it for an operator's `pulse_command` |
| The refusal of the move into "Outside projects" | no adoption; its writes land in the 2.2.0 group as before | no refusal: its first write adopts, as 2.3.0 does |
| `pulse-adopt` written by `adopt` | skipped silently; the group stays under its label (D12 of `pulse-repair`) | read: the items show where the record places them |
| A 2.3.1 snapshot after a downgrade to 2.3.0 and back | none | 2.3.0 rebuilds it without `settings_applied`; 2.3.1 rebuilds once more |

A machine on 2.3.0 takes an agent-authority record of `pulse.project_names` by its register; no path of 2.3.1 writes one, and 2.3.0 shows no name, so nothing it shows changes.

The other way round, a queue of the change command that 2.3.0 left on a machine updated to 2.3.1 is of schema 2 and names no `project_name`; a rebuild of 2.3.1 may queue behind it. The dispatcher gives each change and line change that lacks the field the display name the snapshot read for the delivery shows for its project, `null` when the project has none or is not on the board, so every document 2.3.1 delivers carries it.

## Alternatives rejected

1. A `pulse-project-name` record kind of the pulse stream: a kind per field, and the settings stream already has the validator, the authority, the per-entry fold and the refresh's check.
2. Changing the name through `rename`: couples a cosmetic change to the letters and the index of spellings.
3. The project id as an entry's key: one project can carry two ids (fact 1), and no reader shows the id.
4. A map from key to name as the value: no settings reader reads a map.
5. A whole-list value written under a lock: a lock serializes one machine only; two machines that each add a name keep one list, and a name is lost.
6. Resolving a project by its display name, with collision rules at the write, in the fold and after a sync: an irreversible `adopt` would pick its target through free text, and the rules would have to cover every later source of a collision (a new project's letters, a rename on an older release, two syncs in either order). Removed by D2.
7. A name for "Outside projects": the web page, the language tables and the gate name the group by fixed words in three places.
8. Printing `Name (key)` in the human readers: the owner asked to read the project as it is called; the key stays in every program-facing output.
9. Only warning of the move into "Outside projects" in the write's answer: the record is written before the answer is read, and the move is one-way.
10. A session-block line for a pending adoption now: the block's 400 characters are spent on items, and the refusal names the command; it comes with the folder binding of a later release.
11. A snapshot schema 3 for the upgrade: 2.3.0 refuses it, and two releases on one machine would rebuild each other's file at every entry point (D6).
12. The owner-only fold rule for every operator-only setting, with its metadata taken from `STORE_NATIVE_SETTINGS`: an import cycle (fact 5), and a change of the permissions document's and the vault map's behaviour that this patch has no reason to make.
13. A relayed clear: a clear removes what the owner set; it stays the owner's own command.

## Risks

1. The gate's blind spots (D4.3): an agent can still run the owner's command through a script, a variable or a host without hooks; the record then carries human authority. Accepted, stated in the documentation and the instructions.
2. The relay's remainder (D8): a name the owner said once can be relayed again later in the same session.
3. The refusal of D9 stops an agent's writes from such a folder until the owner acts; the text names the command, and the owner asked for the stop.
4. A `setting-entry` record of the new key is listed rejected on a machine on 2.2.0 or 2.3.0 until it updates.
5. A relayed name whose setting record fails to append leaves the board records of the call written and the name unset; `name_warning` says so.
