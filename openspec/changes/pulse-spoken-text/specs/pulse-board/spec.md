# pulse-board Specification Delta

## MODIFIED Requirements

### Requirement: The board has work lines and items per group

A project SHALL hold work lines (`now`: one line; `recent` and `next`: up to three lines each) per session, as "Work lines are kept per project and session" states, and items. Work lines carry no number, no state and no retention. A write that carries `lines` SHALL replace the writing session's block whole: an absent `now` means none, an absent `recent` or `next` means empty. Such a write SHALL carry `change_text` whenever it changes the session's block, as "A write that changes the work lines carries a sentence" states.

#### Scenario: Work lines replaced whole
- **WHEN** a session's block has `next` lines `a`, `b`, `c` and that session sends `lines` with `now` `x` and `next` `["d"]`
- **THEN** its block reads `now` `x`, `recent` empty and `next` `["d"]`, and another session's block of the same project is unchanged

#### Scenario: Unchanged work lines write nothing
- **WHEN** a session sends work lines equal to its own block's current ones
- **THEN** no record is written for them and the answer's `lines` outcome is `already_recorded`

#### Scenario: Work line limits
- **WHEN** a write sends a line of 201 characters or a line with a line break
- **THEN** the whole call is refused with reason `invalid` naming the field, and no record is written

#### Scenario: A write without its sentence
- **WHEN** a session's block reads `now` `x` and that session sends `lines` with `now` `y` and no `change_text`
- **THEN** the call is refused with reason `invalid` naming `lines.change_text`, and no record is written

### Requirement: The shape of the arguments is checked first

Before it reads anything, the handler SHALL fail as invalid parameters: an unknown property at any level; a value of the wrong JSON type; an `op`, `scope` or `action` outside its list; more than 20 changes or tokens; more than three `recent` or `next` lines; a property a change's action does not take (`rename` takes `letters` and `quote` only; an `answer` of a listed choice takes `item`, `text` and `change_text`; a `checkpoint` takes `label` only, no `change_text`; `change_text` is required on `raise`, `edit`, `close`, `withdraw`, `reopen` and `answer`; `lines` takes `now`, `recent`, `next` and `change_text`, and its `change_text` is a string); a read property on a write or the reverse; a write with neither `lines` nor a change.

#### Scenario: Too many changes
- **WHEN** a write carries 21 changes
- **THEN** the call fails as invalid parameters

#### Scenario: A property the action does not take
- **WHEN** a write carries a `close` with a `summary`
- **THEN** the call fails as invalid parameters

#### Scenario: A rename without letters
- **WHEN** a write carries a `rename` change with a `quote` and no `letters`
- **THEN** the call fails as invalid parameters

#### Scenario: A checkpoint with a change text
- **WHEN** a write carries a `checkpoint` change with `label` and `change_text`
- **THEN** the call fails as invalid parameters, since a checkpoint changes no item

#### Scenario: A close without a text
- **WHEN** a write carries a `close` of `osb5` with an `answer` and no `change_text`
- **THEN** the call fails as invalid parameters naming `change_text`

#### Scenario: A sentence of the lines that is not a string
- **WHEN** a write carries `lines` with `change_text` `42`, or with a property it does not take
- **THEN** the call fails as invalid parameters naming `lines.change_text`, or that property, and no record is written

### Requirement: Refusals come in a fixed order

A call of the right shape SHALL be refused as a whole, in this order, for `child-session`, `not-on-store`, `no-group`, `busy` and `incomplete-read`. Its work lines SHALL then be checked (`invalid`, with `index` `null`: a write that changes the session's block without `lines.change_text`, or with a sentence that breaks the rule of a change text, is refused naming `lines.change_text`). Its changes SHALL then be checked in index order, each against the board as the earlier accepted changes of the call leave it, and within a change in this order: its values (`invalid`), its token (`unknown-number`, or `invalid` naming `number` when the spelling names several items), its project (`other-project`), its state (`closed`, `not-closed`). Every refusal is collected.

#### Scenario: A child session on a machine without a store
- **WHEN** a child session writes on a machine without a store
- **THEN** the call is refused with reason `child-session`

#### Scenario: A shard of the board that cannot be read
- **WHEN** a shard of the `pulse` stream of `shared` cannot be read whole and an agent writes, then reads
- **THEN** the write is refused with reason `incomplete-read` naming the shard and writes no record, and the read answers what could be read with `incomplete` naming the shard

#### Scenario: A later change sees an earlier one
- **WHEN** item `osb9` is `done` and one write carries a reopen of `osb9` with a reason and then an edit of its deadline
- **THEN** both changes are `recorded`, and item `osb9` is `open` in round 2 with the new deadline

#### Scenario: One key twice in a batch
- **WHEN** one write carries two raises with key `k` and different summaries
- **THEN** one item is raised, the first result is `recorded` and the second is `updated` with the same token

#### Scenario: Lines without a sentence beside a valid change
- **WHEN** one write carries `lines` that change the session's block with no `change_text`, and a raise with its `change_text`
- **THEN** the call is refused with reason `invalid`, its refusals hold the one for the lines with `index` `null` and field `lines.change_text`, and no record is written, the raise included

## ADDED Requirements

### Requirement: A write that changes the work lines carries a sentence

A write whose `lines` change the calling session's block SHALL carry `change_text` within `lines`: one sentence on what changed in the session's work, under the rule of "A change text is written for the ear". A write without it, or with a sentence that breaks the rule, SHALL be refused `invalid` naming `lines.change_text` and SHALL write nothing, the changes of the same call included. A write that clears the block SHALL need the sentence as well.

#### Scenario: A write with its sentence
- **WHEN** a session sends `lines` with `now` `Building the index` and `change_text` `The index build has started`
- **THEN** the write answers `lines` `recorded`, and the session-lines record holds the sentence, trimmed, as `text`, beside the lines

#### Scenario: A write that changes the lines without a sentence
- **WHEN** a session whose block reads `now` `Building the index` sends `lines` with `now` `Index built` and no `change_text`
- **THEN** the call is refused `invalid` naming `lines.change_text`, its message says the sentence is required, and no record is written

#### Scenario: The changes of the same call
- **WHEN** one write carries such `lines` and a raise that carries its own `change_text`
- **THEN** the call is refused as a whole and the raise is not recorded

#### Scenario: A write that clears the lines
- **WHEN** a session sends `lines` with `now` `null`, `recent` and `next` empty, and no `change_text`, and then the same lines with `change_text` `The work on the index is done`
- **THEN** the first call is refused `invalid` naming `lines.change_text` and the block stays; the second is recorded, the block leaves the board, and its record holds `text` `The work on the index is done`

#### Scenario: Lines equal to the session's own block
- **WHEN** a session sends work lines equal to its own block's current ones, with no `change_text` or with a sentence that passes the rule
- **THEN** the answer's `lines` outcome is `already_recorded` and no record is written

#### Scenario: The same lines with a sentence that breaks the rule
- **WHEN** a session sends work lines equal to its own block's current ones with a `change_text` that breaks the rule
- **THEN** the call is refused `invalid` naming `lines.change_text` and no record is written

#### Scenario: A host with no session identity
- **WHEN** a session on a host that gives no session identity sends `lines` with no `change_text`
- **THEN** the call is refused `invalid` naming `session`, as before this change

### Requirement: The sentence of the lines is kept with the block

The sentence SHALL be stored, trimmed, as `text` of the session-lines record, and a session block of the snapshot SHALL hold the `text` of the record that set its lines. A record without `text`, which releases before 2.5.0 wrote, SHALL fold with no sentence, and a snapshot of 2.4.0 SHALL be read with `text` `null`. Whether two snapshots hold the same lines SHALL be judged by the lines alone.

#### Scenario: A record without a sentence
- **WHEN** a session-lines record without `text` is folded
- **THEN** its block holds the lines and `text` `null`, in the fold, in the snapshot and in the line change a rebuild reports for it

#### Scenario: A snapshot 2.4.0 built
- **WHEN** a snapshot whose session blocks carry no `text` is read after the update
- **THEN** each block reads `text` `null`, the snapshot is a usable previous one, and the first rebuild reports no line change for a block whose lines did not change

#### Scenario: A block whose lines change after the update
- **WHEN** a session writes new lines with a sentence after the update
- **THEN** its block carries that sentence

#### Scenario: A sentence that is not a text
- **WHEN** a session-lines record carries a `text` that is `null`, empty or not a string
- **THEN** the record is rejected as invalid, naming `text`

### Requirement: A record 2.5.0 wrote still folds on 2.4.0

A session-lines record that carries `text` SHALL pass the record check of release 2.4.0 unchanged, since that check reads the fields it names and ignores every other: a machine on 2.4.0 folds the record and shows its lines. A body without a field that check names SHALL be refused by it as before.

#### Scenario: The check of 2.4.0 on a record of 2.5.0
- **WHEN** the record check of 2.4.0 reads a session-lines record 2.5.0 wrote, with `text`
- **THEN** it refuses nothing, and it still refuses a body that lacks `session`

### Requirement: A change text is written for the ear

A change text SHALL be refused `invalid` naming its property when it holds, wherever it stands and whatever its case: an address (a link of any scheme, a `mailto:` or `tel:` address, a `www.` site or a bare domain); an e-mail address; a file path or a file name (a set of initials is neither); the token of an item on the board; an identifier or a hash (a git hash, a UUID, a long key, a word with an underscore between letters or digits); or code (a call, a command-line flag). A common directory name and a set of initials (capital letters only) SHALL be compared as written. The dot that closes a sentence SHALL NOT be part of a path or of the fragment a refusal quotes.

#### Scenario: An address
- **WHEN** a change text holds `mailto:owner@example.org` or `www.example.org`, or the bare domain `example.dev`, `dev.example.org`, `Example.org`, `x.org` or `example.technology`
- **THEN** it is refused `invalid`: naming "an address" for the first two and "a domain" for the others, each with the fragment

#### Scenario: An address of a scheme
- **WHEN** a change text holds `https://example.com/repo` or `ftp://example.org/file`
- **THEN** it is refused `invalid` by the check that was there before, whose message names no fragment

#### Scenario: A file path or a file name
- **WHEN** a change text holds `src/core/pulse/watch.ts`, `~/.config/example`, `./scripts/release.sh`, `feat/pulse-notices`, `/etc/hosts`, `src/core`, `src\core`, `src/core/pulse` or `core/pulse/watch.ts`, or the file name `watch.ts`, `Watch.ts`, `WATCH.TS`, `README.md`, `config.yaml`
- **THEN** it is refused `invalid`: naming "a file path" for the first nine and "a file name" for the others, each with the fragment; the last two paths are known by a common directory name and by a file extension, since the number of names alone makes no path

#### Scenario: The dot that closes a sentence
- **WHEN** a path stands at the end of a sentence written in the user's language ("Fixed core/pulse/watch.ts.", "Error in src/core/pulse.") or a file name does ("File watch.ts fixed.")
- **THEN** the dot is no part of it: the first is refused `invalid` naming "a file path" with `core/pulse/watch.ts`, never "a file name" with `watch.ts`; the second naming "a file path" with `src/core/pulse`; the third naming "a file name" with `watch.ts`; and the fragment of any kind never ends in that dot

#### Scenario: A set of initials
- **WHEN** a change text holds a dotted word of single capital letters, each closed by a dot (`J.C.`, `D.C.`, `M.H.`, `U.S.`), as in `Release approved by J.C. Smith.`, `Shipped to Washington, D.C.` or "Agreed with J.C. and M.H." written in the user's language
- **THEN** it is accepted: a set of initials is never a file name, a domain or a path, while `main.c`, `Watch.ts` and `README.md` are refused naming "a file name", and so is the same word without its closing dot (`J.C`)

#### Scenario: A directory name is compared as written
- **WHEN** a change text holds `src/Core`, or `Src/core`
- **THEN** the first is refused `invalid` naming "a file path" with `src/Core`, and the second is not a path: the list of directory names is lower case and the first name of the run is taken as written

#### Scenario: A dotted chain a call ends
- **WHEN** a change text holds `store.cache.write()`
- **THEN** it is refused `invalid` naming "a call" with the whole chain, never "a domain" with a part of it; the parentheses make the call, so without them `store.write` is refused naming "a domain"

#### Scenario: An e-mail address
- **WHEN** a change text holds `owner@example.org`
- **THEN** it is refused `invalid` naming "an e-mail address", with the fragment

#### Scenario: A token of the board
- **WHEN** the board holds the items `osb4` and `bc15` and a change text holds `osb4`, `OSB4` or `=bc15`
- **THEN** it is refused `invalid` naming "an item token", with the fragment

#### Scenario: An identifier or a hash
- **WHEN** a change text holds the git hash `3f9a2c1d`, or `sess_4f7ac00e`, `OPEN_SECOND_BRAIN_SESSION_ID`, `change_text`, `01JD3F5Q8Z0000000000000001` or `550e8400-e29b-41d4-a716-446655440000`
- **THEN** it is refused `invalid`: naming "a hash" for the first and "an identifier" for the others, each with the fragment

#### Scenario: Code
- **WHEN** a change text holds `store.write()`, `foo()` or `Foo.bar.baz()`, or the flag `--force`, or `-rf` after white space
- **THEN** it is refused `invalid`: naming "a call" for the first three and "a command-line flag" for the others, each with the fragment

#### Scenario: What passes
- **WHEN** a change text holds a number, a version, a date, a time or a product name, as in `PR 149`, `2.4.0`, `2.5.0.1`, `macOS`, `Wi-Fi`, `Node.js 22`, `v2.5.0`, `ASP.NET`, `Vue.js`, `TCP/IP`, `CI/CD`, `GPT-5.4`, `RTX 4080 SUPER`, a token no item on the board holds (`osb9`), or a dash between words
- **THEN** it is accepted

#### Scenario: A date, a fraction and words round slashes
- **WHEN** a change text holds a run of digits only round slashes (`05/12/2026`, `1/2`, `24/7`), names with capitals (`Linux/macOS/Windows`, `macOS/Windows`), or three names of lower-case letters and digits (`ios/android/web`, `web/desktop/mobile`, `dev/stage/prod`, `km/m/mm`)
- **THEN** it is accepted: a run of digits is never a path, and the number of names alone makes no path

#### Scenario: A hyphen in a name round a slash
- **WHEN** a change text holds two names round a slash and a hyphen stands in the first only (`Wi-Fi/Bluetooth`, `GPT-5.4/Claude`), bare or in a sentence
- **THEN** it is accepted; while the first name is not all capitals, a hyphen in a name after the first is still a path (`feat/pulse-notices`, `releases/pulse-notices`) and so is an underscore in any name (`my_module/lib`); behind a first name of all capitals neither makes a path (`TCP/IP-based`, and `TCP/IP_based`, which is refused naming "an identifier")

#### Scenario: A product and an abbreviation
- **WHEN** a change text holds a product as a whole dotted word, whatever its case (`Node.js`, `express.js`, `Socket.IO`), an abbreviation (`e.g.`, `i.e.`, `9 a.m.`, `5 p.m.`, `etc.`, `vs.`), or the two together (`Node.js vs. Deno.js`)
- **THEN** it is accepted without any list of abbreviations; a product inside a longer chain is no product, so `Socket.IO.example.com` is refused naming "a domain" with the whole chain

#### Scenario: A last label of one letter
- **WHEN** a change text holds a dotted name whose last label is one letter (`Shipped to the U.S. market.`, `Ph.D.`, `a.k.a.`, `J.R.`, `X.Y.Z`)
- **THEN** it is accepted, since no top-level domain has one letter, while `x.org`, `Example.org` and `example.technology` are refused naming "a domain" with the fragment; the exception makes no domain only, as the file name is looked up first, so a last label that is a file extension is refused naming "a file name" (`main.c`)

#### Scenario: A version before its last label
- **WHEN** a change text holds a dotted name whose labels before the last are digits only ("Release 2.5.0.beta built." and "Version 1.2.rc ready.", written in the user's language)
- **THEN** it is accepted, never a domain; the exception makes no domain only, as the file name is looked up first (`1.2.js` is refused naming "a file name"); a label before the last that holds a letter too is a name, and with a last label of two letters or more a domain (`1password.example.com`)

### Requirement: A refusal of the ear says what to write instead

A refusal of the ear SHALL name the property, the kind of what it found and the fragment in parentheses, which never holds the dot that closes the sentence, and SHALL end with what to write instead. A sentence that breaks several rules SHALL be refused once, by the first of these: address, e-mail address, file path, file name, domain, item token, UUID, word with an underscore, hash, long key, call, command-line flag.

#### Scenario: The example of the change
- **WHEN** a change text is "Error in src/core/pulse/watch.ts" written in the user's language
- **THEN** the refusal is `change_text holds a file path (src/core/pulse/watch.ts): name the file in words`

#### Scenario: The words of each kind
- **WHEN** a change text holds a fragment of one kind of the rule
- **THEN** the message ends with "say where it leads in words" for an address, "name the person in words" for an e-mail address, "name the file in words" for a path or a file name, "name the site in words" for a domain, "name the item in words" for a token, "name the thing in words" for an identifier, "say what the commit did in words" for a hash, and "say what it does in words" for a call or a flag

#### Scenario: The sentence of the lines
- **WHEN** the sentence of a write of work lines breaks the rule
- **THEN** the message names `lines.change_text`, as `lines.change_text holds a file name (notes.md): name the file in words`

#### Scenario: One refusal for several breaks
- **WHEN** a change text holds a file path and a hash
- **THEN** the one refusal names the file path

### Requirement: The tokens of the items on the board are refused in a change text

The tokens a change text may not hold SHALL be the token of every item on the board now, as a whole word and whatever its case, also behind the reply sign `=`. The number of an item 2.2.0 raised, which holds no letter, SHALL NOT be a token, and neither SHALL the token of an item that left the board.

#### Scenario: Any case, and behind the reply sign
- **WHEN** the board holds item `osb4` and a change text holds `OSB4` or `=osb4`
- **THEN** it is refused naming "an item token", with the fragment `OSB4`, or `osb4`

#### Scenario: A number of 2.2.0
- **WHEN** the board holds an item raised by 2.2.0 as `12` and a change text holds `12`
- **THEN** it is accepted

#### Scenario: An item that left the board
- **WHEN** item `osb4` is archived and a change text holds `osb4`
- **THEN** its token is no longer one the rule knows, and the text is accepted

#### Scenario: The sentence of the lines is held to the same tokens
- **WHEN** a write of work lines carries a sentence with the token of an item on the board
- **THEN** it is refused `invalid` naming `lines.change_text`

### Requirement: A change text is at most 140 code points on a new write

A change text, an item's and the sentence of a write of work lines alike, SHALL be refused `invalid` naming its property when it holds more than 140 code points after both ends are trimmed, with a message that names the limit. A text a record already holds, of up to 200 code points as releases before 2.5.0 stored it, SHALL still fold and be shown. This takes the place of the limit of 200 that change pulse-repair states.

#### Scenario: At the limit and one over
- **WHEN** a change text holds 140 code points, and then one of 141
- **THEN** the first is accepted and the second is refused with `must hold at most 140 characters (it holds 141)`

#### Scenario: A longer text already stored
- **WHEN** a store holds a raise and an edit whose records 2.4.0 wrote with change texts of 180 code points
- **THEN** they fold with no rejected record, the item's recent changes show both texts as they are, and a new write of the same text is refused

### Requirement: On a raise the change text is the item's gist

On a `raise`, `change_text` SHALL be the item's gist in one sentence: what the owner should know or decide, in plain words, under the rule of the ear. The description of `change_text` and the server instructions SHALL say so in those words.

#### Scenario: The description
- **WHEN** a client lists the tools of the writer server
- **THEN** the description of `change_text` holds "a raise's gist"

#### Scenario: The instructions
- **WHEN** the server instructions of any scope that registers `brain_pulse` are rendered
- **THEN** they hold "on a raise it is the item's gist in one sentence"

### Requirement: The tool describes the sentence of a write and the rule of the ear

`brain_pulse` SHALL describe `lines.change_text` as one sentence on what changed in the session's work, required whenever `lines` change the session's block or clear it. The description of `lines` SHALL say that a write which changes them needs `change_text`. The description of `change_text` SHALL say that the text is read aloud, name the limit of 140 and say that it holds no addresses, files, tokens, ids or code.

#### Scenario: The three descriptions
- **WHEN** a client lists the tools of the writer server
- **THEN** the description of `lines.change_text` holds "required whenever lines change the session's block", the one of `lines` holds "needs change_text", and the one of `change_text` holds "read aloud", "max 140" and "no addresses, files, tokens, ids, code", each within 168 characters

#### Scenario: The caps hold
- **WHEN** the tool definitions are audited
- **THEN** the description of the tool holds at most 300 characters, every property description at most 168, and the audit reports nothing

### Requirement: The instructions state the sentence of every write and the rule of the ear

The core of the pulse rule SHALL state that any item or lines change carries `change_text`, one short plain sentence, the owner's notification of what changed and for what. The tail SHALL state that a change text is read aloud, that on a raise it is the item's gist, and what it may not hold. The bounds of change pulse-notices SHALL still hold.

#### Scenario: The core
- **WHEN** the server instructions of any scope that registers `brain_pulse` are rendered
- **THEN** they hold "Any item or lines change carries change_text" and "the owner's notification of what changed and for what"

#### Scenario: The tail
- **WHEN** the server instructions of any scope that registers `brain_pulse` are rendered
- **THEN** they hold "A change text is read aloud to the owner", "on a raise it is the item's gist in one sentence", "no address, e-mail address, file path or file name, item token, identifier, hash, call or flag" and "no reference to earlier messages; name each in words"

#### Scenario: The bounds
- **WHEN** the instructions of the full, writer and catalog scope are rendered for an agent name of 64 characters
- **THEN** the core ends at or before character 2048 in each, every guarding sentence at or before character 4096 in each, and the tail at or before character 4096 in the writer scope
