# Spec Delta: declared-redaction-patterns

## Purpose

How the owner declares words of their own that are hidden before a text is stored or leaves the machine, and what such a list can never weaken.

## ADDED Requirements

### Requirement: The owner declares words that are hidden

The owner SHALL be able to declare patterns with `o2b brain redaction add <pattern> [--except <pattern>]...`. In a pattern letters, digits and `_ - . @ + ' &` stand for themselves without regard to case, `#` for one digit, `*` for any run of letters, digits, `_` and `-`, and a space for white space, one `-`, one `_` or one `+`. A match SHALL begin and end where no letter, mark or digit stands beside it. A match that no exception covers SHALL be replaced by a placeholder.

#### Scenario: A project number

- **WHEN** `PRJ-####` is declared and an export holds `see prj-2041.pdf, not PRJ-20411`
- **THEN** the export holds `see (redacted-1).pdf, not PRJ-20411`

#### Scenario: A name inside longer words

- **WHEN** `acme` is declared
- **THEN** it is hidden in `_acme_`, `www.acme.com`, `jane@acme.com` and `invoice_acme.pdf`, and `acmeish` is shown

#### Scenario: An exception

- **WHEN** `acme*` is declared with the exception `acme-docs`
- **THEN** `Acme` and `acme-billing` are hidden, and `acme-docs` and `acme-docs.md` are shown

#### Scenario: Two words

- **WHEN** `north wind` is declared
- **THEN** it is hidden in `North  Wind`, over a line break and in `north-wind.md`, and `Go north. Wind comes.` is shown

### Requirement: An ideograph is a word of its own

A match SHALL need no border beside an ideograph, a `*` SHALL take none, and a pattern SHALL NOT have a `*` in a part of a word that holds one. The parts of a word are what stands between `.`, `@`, `+`, `'` and `&`.

#### Scenario: A name in a text without spaces

- **WHEN** two ideographs are declared and a text holds them between others
- **THEN** these two are hidden and the others are shown

### Requirement: A declared word is found however its characters are written

A character that a text writes as percent-encoded bytes or by its number in JSON SHALL be read as that character, but for a plain letter or digit as a percent-encoded byte, which no program writes. An object or an array of JSON that could be parsed before a word was hidden SHALL be parsed after it, also one that is a line of the text: the letter of an escape begins no word there. A string alone, as a path in quotes is, is read as plain text.

#### Scenario: A link that is encoded

- **WHEN** `acme` is declared and an export holds the page `Big Acme.md` and the link `Notes/Big%20Acme.md`
- **THEN** the word is hidden in both, under the same number

#### Scenario: A letter written by its number

- **WHEN** `société` is declared and a line of JSON holds `soci\u00e9t\u00e9`
- **THEN** the word is hidden, and the line is still JSON

#### Scenario: A word behind a backslash

- **WHEN** `north` is declared and a text holds `C:\clients\north`, alone, in quotes or in JSON as `C:%5Cclients%5Cnorth`
- **THEN** the word is hidden

### Requirement: No pattern and no exception weakens the built-in rules

The result with a declared list SHALL be the result without it, in which further words are hidden. A value a built-in rule hides SHALL stay hidden whatever the list and its exceptions say, also when a row was stored with the list and is exported later. An exception SHALL hold for its own pattern only.

#### Scenario: An exception that names a credential

- **WHEN** a pattern has the exception `*` and a text holds a labelled credential
- **THEN** the credential is hidden as before

#### Scenario: Two patterns

- **WHEN** `acme*` has the exception `acme-docs` and `*-docs` is declared too
- **THEN** `acme-docs` is hidden

#### Scenario: A declared word in the name of a credential

- **WHEN** a row holds `{"name": "ACME_TOKEN_OLD", "value": ...}`, `acme*` is declared, and the row is exported
- **THEN** neither the word nor the value is in the export

#### Scenario: A declared word inside a credential

- **WHEN** a row holds a bare token with a declared word in its middle, and the row is exported
- **THEN** no part of the token is in the export

### Requirement: Where the list counts

The list SHALL count in every export behind the export guard but the sealed bundle of secrets, in what is sent to a decision model, in activity rows, in the details of audit rows, in stored payloads, in the prompt kept beside a prepared context and in parked tool results with their previews. It SHALL NOT count in notes, rules, signals, handoff notes and archived sources, which are the memory itself, nor in the answers of tools. The documentation SHALL say both.

#### Scenario: A parked result

- **WHEN** a tool result over the budget holds a declared word in a text and in the path of a page
- **THEN** neither the preview nor the stored artifact holds the word in the text, and the path is as it was

#### Scenario: A note

- **WHEN** an agent writes a note that holds a declared word
- **THEN** the note holds it

#### Scenario: A word of the program itself

- **WHEN** a declared word is the name of a column of the board, of a kind of record or a part of a reference to a stored payload
- **THEN** the item stays in its column, the record keeps its kind, and the reference still leads to the payload

#### Scenario: A row that names a page

- **WHEN** an activity row names a page whose name holds a declared word
- **THEN** the row still names that page, its text fields hide the word but in the target of a link and in a path to a note, and the same event written again has the same number

#### Scenario: Who may read a row

- **WHEN** a row would belong to the private partition without the list
- **THEN** it belongs there with the list too, and a row that would not does not either

### Requirement: What a rule is made from keeps its words

The list SHALL NOT count in a text a rule is still to be made from: the text of a memory a host hands over, which its own row keeps, and an event that waits in the outbox of the device. It SHALL count in every other row made from them.

#### Scenario: A rule out of a session

- **WHEN** a prompt holds a declared word and the marker of a rule, and its event has passed the outbox
- **THEN** the rule holds the word, no row beside it does, and the outbox is empty

### Requirement: An export is never refused for a declared word

In an export a declared word SHALL be hidden in identifiers, paths and links too. One spelling SHALL have one numbered placeholder everywhere in the export, and two spellings SHALL have two. An export that could be parsed without the list SHALL be parsed with it. The name of a field that is a single plain word SHALL stay, and the export SHALL say on standard error how many such names hold a declared word.

#### Scenario: A page whose name holds the word

- **WHEN** `acme` is declared and an export holds the page `acme.md` and a link to it
- **THEN** the export is written, and the link still meets the page under its new name

#### Scenario: A page from an earlier export

- **WHEN** `acme` is declared and an export holds the pages `acme.md` and `(redacted-1).md`
- **THEN** the first is written under a number that no name in the export holds yet, and both keep their texts

#### Scenario: A credential in an identifier

- **WHEN** an identifier or a key above it has the shape of a credential
- **THEN** the export is refused as before, and the message shows the key by its position and not by its name

#### Scenario: A number a later transcript holds

- **WHEN** transcripts are exported, which leave one by one, and a later one holds `(redacted-1)` in its own text
- **THEN** that text stays, and may have the number of a word in an earlier one

### Requirement: An entry that cannot be used is refused when it is given

`add` SHALL refuse, by name of the reason, a pattern without three letters or digits that stand for themselves, or two when it holds an ideograph, one with another character, with a `*` in another place or in a part of a word with an ideograph, one over a length, and one entry too many.

#### Scenario: A pattern that would hide everything

- **WHEN** the owner adds `*`
- **THEN** it is refused, the reason is named, and the list is as before

### Requirement: A damaged entry never stops the program

An entry of the list that cannot be used, and a value that is no list, SHALL be left out while the other entries count; no write, row or export SHALL fail for it. The doctor SHALL name such an entry by its number and never print it. An export SHALL say on standard error that an entry was left out.

#### Scenario: A damaged list

- **WHEN** the second of three entries in the configuration is damaged and an activity row is written
- **THEN** the row is written, the first and the third pattern count, and the doctor names entry 2

### Requirement: The list is found on whatever lines it stands

What stands on the lines below the key `secret_patterns`, up to the next key, SHALL count as its value for every reader, and no command that writes the configuration SHALL drop it. Every other key SHALL be read and written as without a list.

#### Scenario: A list written as items

- **WHEN** the configuration holds `secret_patterns:` with `  - "acme"` on the line below and `o2b init --timezone UTC` runs
- **THEN** the doctor and an export name the value as no list, `add` and `remove` refuse, and the file still holds `acme`

### Requirement: Each word of a pattern begins with a letter, a digit or `#`

A word of a pattern SHALL NOT begin with `_` or `-`, behind a `*` neither, and SHALL NOT be a `*` alone, since a space of a pattern is a `-` or `_` of the text too. Such a pattern SHALL be refused with the forms that are allowed, and an entry of the list that holds one SHALL be named as one that cannot be used.

#### Scenario: A sign ahead of a word

- **WHEN** `north *_wind` is given to `o2b brain redaction add`
- **THEN** it is refused and the message says how a word begins

#### Scenario: A star ahead of a sign

- **WHEN** `*.corp.example` is declared
- **THEN** `www.corp.example` is hidden, and `.corp.example` with nothing ahead of it needs `corp.example`

#### Scenario: A sign behind a word

- **WHEN** `PRJ-*` is declared
- **THEN** `prj-2041` is hidden

### Requirement: The cost has a bound

The number of characters compared for a text SHALL grow in proportion to its length and SHALL be at most twice its length times the characters of the list, for every list that can be declared. Without a declared pattern the text SHALL be handled as before.

#### Scenario: A list made to run long

- **WHEN** the longest list meets one million characters made of the beginnings of its own patterns
- **THEN** the counted comparisons stay within the bound

### Requirement: Only the owner's machine decides the list

The list SHALL be kept in the machine configuration. Nothing in a project folder, in a vault or in a shared store, and no tool call, SHALL add to it, take from it or switch it off. It SHALL be shown by the commands `o2b brain redaction` only, and every other surface that prints the configuration SHALL hide its value.

#### Scenario: A project folder

- **WHEN** a project holds a file or a pointer with such a key
- **THEN** the list is the one of the machine

#### Scenario: The status

- **WHEN** `o2b status --json`, `o2b export-config` or the status tool prints the configuration
- **THEN** the value of the list is hidden

### Requirement: What is stored stays until the owner rewrites it

Declaring or removing a pattern SHALL change no stored row, artifact, payload or source. `o2b brain redaction check <text>` SHALL show what the list hides in a given text and write nothing.

#### Scenario: A row from before

- **WHEN** a pattern is declared after a row with that word was written
- **THEN** the row is unchanged, an export of it hides the word, and the answer of `add` says that stored text is not rewritten
