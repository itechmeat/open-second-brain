# Design

## Context

See `proposal.md` (Why). The facts below bind the approach; each was checked against the tree this change was written on (the branch at 2.4.0, which this change makes 2.5.0).

1. One rule judges an item's change text: `changeTextProblem` in `src/core/pulse/text-shape.ts`, called by `changeTextOf` in `src/core/pulse/outcomes.ts` with the board language. It refuses, in this order: a text that is missing or not a string, one that is empty after trimming, one over the limit, one with a line break, one with a square bracket, a backtick or `://`, and one with a phrase that refers to an earlier reading. Its messages are pinned by `tests/core/pulse/change-text.test.ts`.
2. The rule is called with the board language only. The folded board is at hand where a change is planned: `PlanContext.view` in `outcomes.ts` holds the fold, whose items carry their current `number` and an `archived` mark. No pattern in the tree knows a token of the board.
3. A `pulse-lines-session` record is validated in `src/core/pulse/records.ts` by `firstBad`, which walks the fields it names and ignores every other field of the body; release 2.4.0 runs the same loop with `project_id`, `session`, `now`, `recent`, `next` and `authority`. The fold keeps one block per project and session stamp (`#addSession` in `src/core/pulse/fold.ts`), and the snapshot writes each block through `isSnapshotSession` in `src/core/pulse/snapshot.ts`, which refuses a block with a field of the wrong type.
4. A lines write is planned by `planLines` (`outcomes.ts`) before the changes of the call (`src/core/pulse/handler.ts`): shape, then group, then session identity, then whether the lines equal the session's own block (`already_recorded`). A refusal of the lines is collected with the refusals of the changes, with `index` `null`, and a call with any refusal writes nothing.
5. The change command's queue (`pulse/trigger-pending.json`) and its document hold line changes as the diff of two snapshots reports them (`diffPulse` in `snapshot.ts`); the dispatcher adds `project_name` to a queue 2.3.0 left (`namedQueueChanges` in `src/core/pulse/trigger.ts`) and converts a queue of schema 1 (`carriedLineChange`). The document's schema has been 2 since 2.3.0 and stayed 2 when 2.3.1 added `project_name`.
6. A tool description holds at most 300 characters and a property description at most 168 (`src/mcp/registry-guard.ts`); the description of `brain_pulse` holds 299 and is pinned word for word by `tests/core/pulse/notice-rule.test.ts`. The three descriptions of `change_text`, `lines` and the new `lines.change_text` are the room the tool has.
7. The server instructions are pinned: `tests/mcp/pulse-instruction-fixture.ts` holds the pulse sentences word for word, `tests/fixtures/instruction-bodies/{full,writer,catalog}.txt` hold the rendered bytes, and `tests/mcp/pulse-instruction-offsets.test.ts` pins that the core of the pulse rule ends at or before character 2048 and every guarding sentence at or before 4096, for an agent name of up to 64 characters. Before this change the catalog scope had one character left before the last guarding sentence: it ended at 4095.
8. `PULSE_CHANGE_TEXT_MAX` (`src/core/pulse/constants.ts`) is 200 and is read by the write check only; the record check of a stored `text` is "a non-empty string", with no upper bound. Texts of up to 200 code points are in stores today.
9. Test style: `machines` of `tests/core/pulse/fixtures/machines.ts` with two stores and a shard-folder copy as the simulated syncer; `withChangeText` (`tests/core/pulse/fixtures/change-text.ts`) fills `change_text` on a change and, since this change, on `lines`; frozen copies of a release's reader prove what an earlier release still reads (`fixtures/snapshot-230-reader.ts`, `fixtures/fold-220/`).

## Goals / Non-Goals

**Goals:**

1. Every sentence the owner may hear passes an exact rule, the same on every machine, and each refusal says what to write instead.
2. A write that changes the session's work lines carries a sentence by the same rule, and the sentence reaches the change command with the line change.
3. Nothing a release before 2.5.0 reads changes its meaning: no record kind, no schema, no field that exists; a machine on 2.4.0 folds what 2.5.0 writes.
4. The pulse rule of the instructions still ends its core before 2048 and its guards before 4096 in every scope.

**Non-Goals:**

1. Judging what a sentence means: the rule checks shapes, not sense.
2. A sentence for a change no agent makes (the owner's commands, a renumber, an archive), which keep their fixed sentences.
3. Showing the sentence of the work lines on the page, in a browser notification or in a read; the page raises none for work lines and this change adds none.
4. A read of the owner's conversation, a model call, or a list of the owner's own names and files.
5. A new refusal reason: a bad sentence is `invalid` naming its property, as before.

## Decisions

### D1. One rule for both sentences, naming the property it judges

`changeTextProblem(value, language, tokens, field)` takes the tokens of the board and the name of the property, `change_text` by default and `lines.change_text` for the sentence of a lines write. The checks of before run first, in their order and with their messages, so no refusal an agent has seen changes; the rule of the ear follows them; the limit is 140 (D7).

*Why:* one rule for every sentence the owner hears; a refusal names the property the agent must change, and an agent that reads `lines.change_text is required` knows it is the lines.

*Alternative:* a second rule for the lines. Rejected: two rules drift, and the spec says "same rules as an item's `change_text`".

### D2. The rule of the ear is an ordered table of patterns

The rule is a list of steps tried in a fixed order; the first that matches names the refusal, so a sentence that breaks several is refused once. Every pattern is ASCII-only and case-insensitive, and a token, a UUID and a long flag are whole words: no letter, digit or underscore of any script may stand before or after them, so a letter outside the Latin script beside a token does not hide it. Two things are compared as written. A directory name: the pattern finds a run whatever its case, but a path is known by a common directory name only when the first name of the run is that name in lower case (`src/Core` is a path, `Src/core` is not). The exception made for a set of initials, which holds for capital letters only (`J.C.` is no file, `j.c.` is one).

| Order | Category | What it matches | What it says |
| --- | --- | --- | --- |
| 1 | an address | `scheme://…`, `mailto:…`, `tel:…`, `www.…` | say where it leads in words |
| 2 | an e-mail address | `name@domain.tld` | name the person in words |
| 3 | a file path | names round a slash or a backslash that make a path (see below) | name the file in words |
| 4 | a file name | a dotted name whose last label is a file extension of a closed list, whatever the case, unless the whole is a product or a set of initials (capitals only, as written) | name the file in words |
| 5 | a domain | a dotted name whose last label is two letters or more, whatever the case, unless it is a product | name the site in words |
| 6 | an item token | a token of the board as a whole word, any case | name the item in words |
| 7 | an identifier | a UUID | name the thing in words |
| 8 | an identifier | a word with an underscore between letters or digits | name the thing in words |
| 9 | a hash | 7 to 40 hexadecimal characters holding a digit and a letter | say what the commit did in words |
| 10 | an identifier | 16 or more letters and digits holding both (a ULID, a key) | name the thing in words |
| 11 | a call | `foo()`, `store.write()`, `Foo.bar.baz()`, each with its parentheses; a dotted chain without them is a dotted name (`store.write` is a domain) | say what it does in words |
| 12 | a command-line flag | `--force` as a whole word, or `-rf` right after white space or at the start | say what it does in words |

The order puts the most telling shape first: an address before the e-mail address or the domain it holds, a path before the file name or the domain of its last name, a UUID and a word with an underscore before the hash either holds, a hash before the long token it also is. An address with `://` never reaches the table: the check of before refuses it, with its message that names no fragment.

*A dotted name is a file, a site or neither.* A dotted name is taken whole (`watch.ts`, `Node.js`, `dev.example.org`, `Socket.IO.example.com`). Its last label is looked up in a closed list of file extensions (source, config, data, image, archive and documentation extensions), whatever the case of either: `watch.ts`, `Watch.ts` and `WATCH.TS` are files. The file is looked up first: the two rules after it make no site and save no file, so `main.c` and `1.2.js` are files. A last label of two letters or more makes a bare domain, whatever the case of the name: `example.dev`, `Example.org`, `x.org` and `example.technology` are sites. A last label of one letter makes no site, since no top-level domain has one letter: `U.S.`, `Ph.D.`, `a.k.a.` and `e.g.` are words. A version is never a site: a last label of digits only (`2.5.0.1`) or labels of digits only before the last (`2.5.0.beta`, `1.2.rc`); a label before the last that holds a letter too makes a name, and a site when the last label is two letters or more. One closed list stands outside the file names and the sites: the products, each as a whole dotted word and whatever its case (`Node.js`, `Vue.js`, `Next.js`, `Nuxt.js`, `Express.js`, `React.js`, `Three.js`, `D3.js`, `Ember.js`, `Chart.js`, `Discord.js`, `Deno.js`, `ASP.NET`, `Socket.IO`). A set of initials is outside them by its shape and by no list: single capital letters, each closed by a dot of the text (`J.C.`, `D.C.`, `M.H.`, `U.S.A.`), are no file, though their last letter may be an extension (`c`, `h`), and no site. The dot tells them from a file: `J.C` with no dot after it is a file, and so is `j.c.`. No list of abbreviations stands: `e.g.`, `i.e.`, `a.m.` and `p.m.` have a last label of one letter, and `etc.` and `vs.` close with their only dot, so they never make a dotted name. A product is one only as a whole dotted word: `Socket.IO.example.com` is a site. A chain that goes on past its last label is no dotted name, so the names of a chain a call ends are left to the step of a call: `store.cache.write()` is a call, and `store.cache` is never reported as the domain.

*Names round a slash are a path when they look like one.* `src/core/pulse/watch.ts`, `~/.config/example`, `./scripts/release.sh`, `feat/pulse-notices`, `/etc/hosts`, `src\core`, `C:\Users\name` and `src/core/pulse` are paths; `TCP/IP`, `CI/CD`, `24/7`, `input/output`, `05/12/2026`, `Linux/macOS/Windows`, `Wi-Fi/Bluetooth`, `GPT-5.4/Claude`, `ios/android/web`, `dev/stage/prod`, `km/m/mm` and "and/or" written in letters outside the Latin script are words. A run (two names or more, wherever it stands; or one name or more behind a slash or a drive, after white space or at the start) is a path when it opens with a slash or a drive, starts from here or from home, holds a backslash, holds a name with a file extension (`core/pulse/watch.ts`; in a run of two names a product is no file, so `Python/Node.js` and `Node.js/Python` are words unless another sign makes a path, as `src/Node.js`), starts with a common directory name (`src`, `lib`, `docs`, `doc`, `test`, `tests`, `scripts`, `bin`, `app`, `apps`, `packages`, `config`, `dist`, `build`, `node_modules`, `etc`, `usr`, `var`, `tmp`, `home`, `plugins`, `skills`, `hooks`, `openspec`; compared as written, so `src/Core` is a path and `Src/core` is not), or, while its first name is not all capitals (`TCP/IP-based` and `TCP/IP_based` are no path to it), holds an underscore or a name after the first joined by a hyphen. A hyphen in the first name does not count: a first name is often a product (`Wi-Fi/Bluetooth`, `GPT-5.4/Claude`). A run made only of digits is a date or a fraction and is never a path. The dot that closes a sentence is no part of a run: `core/pulse/watch.ts.` is the path `core/pulse/watch.ts` and `src/core/pulse.` names `src/core/pulse`, quoted without the dot, so the dot hides no extension. The dot comes off after a name that is not made of dots only: a last name made of dots is the path's own and is kept whole, in the middle of a sentence and at its end (`src/..`, `lib/.`). A dot that closes a run after a set of initials is the initials' own: `x/J.C.` is no path.

*Why the rule refuses less than it did at first.* A false refusal blocks an agent's write, while a miss only makes the phone read a slash or a dot, so where the rule is in doubt the text passes. The second review of the change took out four clauses that refused sentences an agent writes: a hyphen in the first name of a run (`Wi-Fi/Bluetooth`), three names of lower-case letters and digits round slashes (`ios/android/web`, `km/m/mm`), a last label of one letter taken as a site (`U.S.`, `Ph.D.`), and a version whose labels before the last are digits only (`2.5.0.beta`, `1.2.rc`). A path is still known by how it opens, by a backslash, by a directory name and by a file extension, and a site by a last label of two letters or more.

*Why the rule refuses less than it did after the second review.* The third review of the change found two more false refusals. A set of initials whose last letter is an extension (`J.C.`, `D.C.`, `M.H.`) was taken for a file name; initials are now known by their shape, single capital letters each closed by a dot of the text, and a file is still a file (`main.c`, `Watch.ts`, `README.md`, and `J.C` with no dot after it). The dot that closes a sentence was taken for the end of a path, where it hid the extension of the last name: `core/pulse/watch.ts.` was refused as the file name `watch.ts`, and a path known by its directory was quoted with the dot (`src/core/pulse.`). The dot is no part of a run now, so the path is named whole, without it, and no fragment of any kind ends in the dot that closes the sentence.

*Why the rule refuses less than it did after the third review.* The fourth review of the change found two more false refusals. The extension of a product was taken for a sign of a path once the dot of the sentence came off the run (`Python/Node.js.`); in a run of two names a product is no file now, while a run of three names or more holds it for one (`core/pulse/Node.js`). The dot came off a run whose last name is made of dots (`src/..`, `lib/.`) and cut that name to nothing; it comes off after a name that is not made of dots only.

*Why:* a table of patterns is the same on every machine, needs no dependency, costs microseconds on the write path, and each step can say exactly what to write instead. The acceptance tables of the change (24 rows refused, 14 passed) run through the rule in `tests/core/pulse/spoken-text.test.ts`, one case per row; the rows the first review of the change brought follow them (8 refused, 8 passed), the rows of its second review follow those (6 refused, 12 passed), and the rows of its third review follow those (5 refused, 3 passed), and the rows of its fourth review follow those (4 refused, 4 passed).

*Alternatives.* A link detector or a tokenizer library for code (rejected: a dependency for six shapes, and none names what to write instead). A model call (rejected: the write path makes none, and the rule must be the same everywhere). Refusing only what stands in backticks (rejected: no row of the tables has a backtick, and backticks are refused already). A list of the owner's files (rejected: the server would read the vault to judge a sentence).

### D3. The tokens come from the board the write is planned against

`boardTokens(view)` in `src/core/pulse/tokens.ts` is the current `number` of every item of the fold that is not archived and whose number holds an ASCII letter. `planLines` and `changeTextOf` pass `boardTokens(ctx.view)`, so the tokens are those of the board as this write sees it, after the writes synced to this machine.

*Not tokens:* the number of an item 2.2.0 raised (`12`, `2.1`) reads as a number and passes; the token of an item that left the board; a word that merely contains a token (`osb45`, `nosb4`). The former token of a renumbered item (`was`) is not added on its own: after a renumber it is the current token of the item that kept the number, so the rule refuses it anyway, and the spec says "on the board now".

### D4. The sentence of a lines write is required when the block changes

`planLines` reads `lines.change_text` after the shape, the group and the session identity, and before any change of the call is planned:

1. the sentence is judged by `changeTextProblem(…, "lines.change_text")`.
2. a refusal stands unless the lines equal the session's own block and no sentence was given.
3. lines that equal the block answer `already_recorded` and write nothing; a sentence given with them is judged all the same.
4. otherwise the record is written with `text`, the sentence trimmed.

A clearing write (`now: null`, empty `recent` and `next`) changes the block and needs the sentence. A write of no lines by a session that has no block yet is refused too: it is not "the same lines", and one rule is easier to follow than two.

*Stored and folded.* The `pulse-lines-session` body gains `text`, optional: absent is valid (a record a release before wrote), present it must be a non-empty string. The fold reads a block's `text` from the record that set its lines and `null` when it carries none; the block of a 2.2.0 group keeps `null`.

*The snapshot.* A session block of `pulse/board.json` gains `text`: optional in the file (a snapshot of 2.4.0 has none) and always written by this release. `readPulseSnapshot` returns every block with a `text`, `null` when the file holds none, so no caller meets a missing field. The snapshot schema stays 2. Whether two snapshots hold the same lines is judged by `now`, `recent` and `next` alone, so the first rebuild after the update reports no line change for a block whose lines did not change.

*Why:* the sentence is the agent's account of a write, so it is judged and stored with the write; `already_recorded` keeps its meaning (nothing to say about a write that changes nothing), and a bad sentence is never stored silently.

### D5. The sentence travels with the line change; the schema stays 2

`diffPulse` gives a line change the `text` of its block, `null` when the block has none. In the queue and the document every line change carries `text`: the dispatcher adds `text: null` to a line change of the queue that has none (a queue 2.4.0 left, schema 2 without the field) and to the line changes of a queue of schema 1 it converts. Nothing else of the document changes.

*Schema 2 stays:* `text` is a field added to one kind of entry, as `project_name` was in 2.3.1; a handler that reads named fields needs no change, and one that reads `text` of a line change must show nothing for `null`. The docs and the changelog say so.

*A block that left the board is no line change:* the diff lists the blocks the new snapshot holds, so a write that clears a session's block queues nothing, and its sentence stays on the record alone. This is documented and tested (`docs/brain-store.md`).

### D6. Upgrade: nothing to migrate, and 2.4.0 folds what 2.5.0 writes

No record is rewritten and no snapshot is rebuilt for its own sake: a snapshot of 2.4.0 is a valid previous one (its blocks read `text` `null`).

*A machine on 2.4.0* names no `text` of a session-lines record and ignores the field, as it ignores every field it does not name, so a record 2.5.0 wrote still folds there; `tests/core/pulse/fixtures/lines-record-240-reader.ts` is the frozen check of 2.4.0 and proves it. Its own writes of work lines carry no sentence: the block reads `text` `null` on an updated machine, and the line change carries `text` `null`.

### D7. The limit is 140 on a new write, and a stored longer text still folds

`PULSE_CHANGE_TEXT_MAX` is 140 and is read by the write check of both sentences. The record check keeps "a non-empty string" with no upper bound, so a text of up to 200 code points that 2.4.0 stored folds and is shown as it is. The check pins both: 140 pass, 141 are refused naming the limit; a raise and an edit stored with 180 code points fold with no rejected record, and a new write of the same text is refused.

*Why 140:* one sentence is heard in about ten seconds. *Why it binds new writes only:* refusing a stored record would reject a board an earlier release wrote.

### D8. Where the texts went, and the measured offsets

*The tool.* The description of `brain_pulse` holds 299 of 300 characters and every word of it is pinned, so the gist stands in the description of `change_text`, where an agent reads what to write (168 characters, at the cap): "All but rename, name, checkpoint: read aloud: a raise's gist, else what changed and for what; board language, one line, max 140; no addresses, files, tokens, ids, code." The new property `lines.change_text` (164): "One sentence in the board language on what changed in the session's work, under change_text's rule; required whenever lines change the session's block, or clear it." The description of `lines` (161) says that a write which changes them needs `change_text`.

*The instructions.* The core had no room for a new sentence (D2 of change pulse-notices: in the catalog scope the last guarding sentence ended at 4095 of 4096), so the core sentence that introduced the change text was replaced by one that covers both writes, one character longer: "Any item or lines change carries change_text: one short plain sentence, the owner's notification of what changed and for what." (127 characters, net +1.) The gist and the rule of the ear stand in the tail, which has room, as one sentence: "A change text is read aloud to the owner: on a raise it is the item's gist in one sentence, and it holds no address, e-mail address, file path or file name, item token, identifier, hash, call or flag, and no reference to earlier messages; name each in words." (259 characters, net +175, the tail now ends at 3449 of 4096 in the writer scope.)

The offsets, measured by rendering the three scopes (`tests/mcp/pulse-instruction-offsets.test.ts` pins them; characters of the whole text, identity line included):

| Scope, agent name | Core | Guards | Task board | Last guarding sentence ends | Tail | Whole text |
| --- | --- | --- | --- | --- | --- | --- |
| full, 9 characters | 304 to 1842 | 1844 to 2490 | 2956 to 4791 | 3752 | 4793 to 5695 | 6295 |
| writer, 9 characters | 304 to 1842 | 1844 to 2490 | none | 2490 | 2492 to 3394 | 5190 |
| catalog, 9 characters | 170 to 1708 | 1710 to 2356 | 3245 to 5080 | 4041 | 5082 to 5984 | 5984 |
| full, 64 characters | 359 to 1897 | 1899 to 2545 | 3011 to 4846 | 3807 | 4848 to 5750 | 6350 |
| writer, 64 characters | 359 to 1897 | 1899 to 2545 | none | 2545 | 2547 to 3449 | 5245 |
| catalog, 64 characters | 225 to 1763 | 1765 to 2411 | 3300 to 5135 | 4096 | 5137 to 6039 | 6039 |

The core ends at 1897 of 2048 at worst (151 left) and the last guarding sentence of the catalog scope ends at 4096 of 4096: that scope has no room left before its guards. The table of D2 in `openspec/changes/pulse-notices/design.md` carries the same numbers.

*Alternative:* a shorter core sentence that also states the ear rule. Rejected: no wording of the rule fits the one character the catalog scope had, and the rule is read where it is used least often, so the tail is its place.

### D9. The documentation says what changed

`docs/mcp.md` ("Writing the board" item 1, "The change text" with a table of what a sentence may not hold and what to write instead, the values, the refusals), `docs/brain-store.md` ("The change command's payload": `text` on a line change in the example and a paragraph on 2.5.0, the record kinds, a cleared block), `src/core/store/FORMAT.md` (the session-lines body, the change text, the queue), `CHANGELOG.md` (`## [2.5.0]`).

## Risks / Trade-offs

- [A sentence is refused that reads well] A word pair round a slash whose second name carries a hyphen (`read/write-heavy`, `Bluetooth/Wi-Fi`), a version whose first label opens with a letter (`v1.2.rc`), a word of two letters after a dot (`Mr.Robot`), or an English line that starts with `-word` after white space is refused. → The refusal names the fragment and what to write instead, so the agent rewords once; the rows are in the tests, and the closed lists (products, directory names, extensions) are the places to widen.
- [A sentence passes that reads a path or a site by ear] Since the second review the rule refuses less: a hyphen in the first name of a run (`Wi-Fi/Bluetooth`), three names round slashes (`ios/android/web`, `km/m/mm`), a last label of one letter (`U.S.`, `Ph.D.`) and a version before its last label (`2.5.0.beta`) pass, and so does a path of plain names behind no known directory (`components/button`); since the third review a file spelled like a set of initials at the end of a sentence passes too (`J.C.`, `D.C.`). → Accepted: a false refusal blocks an agent's write, while a miss only makes the phone read a slash or a dot.
- [A token the rule does not know] The token of an item that left the board, or of a number 2.2.0 gave, passes. → Accepted by the spec ("on the board now"): such a spelling reaches no item.
- [The sentence of a clearing write is never heard] The block leaves the board, so no line change carries it. → Documented; the sentence stays on the record.
- [An agent on the instructions of 2.4.0] It writes lines without a sentence and is refused; its own server of 2.4.0 accepts such writes, so those blocks carry `text` `null`. → The refusal names `lines.change_text` and says what to send; every session restarted after the update reads the new instructions.
- [The catalog scope is full before its guards] The last guarding sentence ends at 4096 of 4096 for a 64-character agent name. → The offsets test fails on any sentence added before the guards; a later change takes its room from another sentence.
- [The gist is in a property description] The tool's own description does not say "gist". → The property `change_text` is where an agent reads what to write, the instructions say it, and a test pins both.

## Migration Plan

Update the release; nothing is rewritten. Roll back to 2.4.0 at any time: it ignores `text` on a session-lines record and on a session block of the snapshot (its checks read the fields they name, as the frozen reader of the record check and the one of the snapshot of 2.3.0 show), shows the block's lines, and takes a snapshot 2.5.0 built as its previous one.
