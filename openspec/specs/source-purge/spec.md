# source-purge Specification

## Purpose

What forgetting a source, or a folder of sources, removes and keeps, and in which steps.

## Requirements

### Requirement: A forget is one write

A confirmed forget SHALL append its removals together, first the archived texts no other page cites, then the signals and pages, then the rules whose signals went, with one append for each partition in each step, and SHALL then read back what is left. What it removes, reports and records SHALL be the same as before, apart from the two requirements that follow, which hold for one source as for a folder.

#### Scenario: Two hundred entries

- **WHEN** a source with 200 entries is forgotten
- **THEN** the store gains at most three appends for each partition concerned, and none of the entries is readable

#### Scenario: A signal that could not be removed

- **WHEN** the append of the private signals fails
- **THEN** the rules that rest on them stay

#### Scenario: A failed append

- **WHEN** the append fails
- **THEN** the command names what is still there and does not exit with 0

### Requirement: A forget takes what rests on the source alone

1. A retired rule that rests on removed signals alone SHALL go with them and be named, and one with another ground, or one the owner rejected, SHALL stay and be named.
2. The archived text of a source that no other page cites SHALL go before the last page that cites it and be named, and one that stays SHALL be named with the reason.

#### Scenario: One source with a retired rule and an archived text

- **WHEN** the one source of a retired rule and of an archived text is forgotten
- **THEN** both are named in the preview and gone after the confirmation

#### Scenario: A rule the owner rejected

- **WHEN** the one source of a rule the owner rejected is forgotten
- **THEN** the page of the rule stays with its rejection and is named, for a folder with that reason

#### Scenario: A stop between a text and its page

- **WHEN** the process dies after the archived text went and before the page that cites it
- **THEN** the next preview names the page, and no archived text is left without one

#### Scenario: A text that could not go

- **WHEN** the archived text cannot be removed
- **THEN** the page that cites it stays, both are named, and the command does not exit with 0

### Requirement: A forget keeps what is not surely of the source

1. An original that is itself a link SHALL stay with the file it leads to, and both SHALL be named.
2. A source in a folder of the vault that leads to no file, and for a folder also a name that can be more than one, SHALL be named with the reason, and no file SHALL be removed for it.
3. A rule the owner wrote or ended SHALL stay in a brain store when an agent forgets its source, and be named among what stays instead of among the failures.

#### Scenario: A name that can be two files

- **GIVEN** an entry names its source `[[Report #3]]`, and `Report.md` and `Report #3.pdf` both lie there
- **WHEN** the folder is forgotten with its originals
- **THEN** both files stay, and the answer gives the name with both files

#### Scenario: A name without its ending

- **GIVEN** an entry names its source `[[v1.2beta]]` and the file is `v1.2beta.md`
- **WHEN** the folder is forgotten with its originals
- **THEN** the file stays, and the answer says that no file was found under the name and which file it can be

### Requirement: A folder is a scope

With `--folder` the forget SHALL cover every source whose path inside the vault lies under the named folder. An entry that states its sources and has all of them there SHALL be removed. Every other entry SHALL stay, and one that names a file of the folder SHALL be listed with the reason. The vault itself, `Brain/`, a path outside the vault and a folder that reads like the address of a site SHALL be refused.

#### Scenario: An entry over two files of the folder

- **WHEN** a signal cites two files of the folder and nothing else
- **THEN** it is removed

#### Scenario: An entry over a file outside

- **WHEN** a signal cites one file of the folder and one outside
- **THEN** it stays and the preview lists it

#### Scenario: A retired rule

- **WHEN** a retired rule rests on signals of the folder alone
- **THEN** it is counted in the preview and removed, and `rules restore` never lists it again

#### Scenario: A retired rule with another source

- **WHEN** one of its signals cites a file outside the folder
- **THEN** it stays and the preview lists it with the reason

#### Scenario: An archived text

- **WHEN** the summaries that go are the only pages that cite the archived text of a source
- **THEN** the preview names the text and the confirmation removes it

#### Scenario: An archived text another page cites

- **WHEN** a page that stays cites the same archived text
- **THEN** the text stays, and the preview counts it and names the page

#### Scenario: A folder that is gone

- **WHEN** the folder was deleted from the vault before
- **THEN** its entries are found and can be forgotten

#### Scenario: A folder with a similar name

- **WHEN** the folder is `Clients/Acme` and a source lies in `Clients/Acme Old`
- **THEN** that source is not covered

### Requirement: A folder is as protected as one source

Every protection of the forget of one source SHALL hold for a folder, and what it keeps SHALL be listed with the reason.

#### Scenario: A rule with an inbox page

- **WHEN** every signal of a rule cites the folder and a page of the inbox has the id of one of them
- **THEN** the rule stays and the preview gives that reason

#### Scenario: A closed folder

- **WHEN** a derived page lies in a closed folder, or in one of version control or keys
- **THEN** nothing there is removed or written, and the preview says so

#### Scenario: A page that only links

- **WHEN** a page of another source links to a file of the folder
- **THEN** it stays

#### Scenario: A signal without a source

- **WHEN** a signal states no source and its text links to a file of the folder
- **THEN** it stays and the preview lists it

#### Scenario: Originals

- **WHEN** a folder is forgotten with its originals and holds a note no entry was made from
- **THEN** that note stays

#### Scenario: An original that cannot be read

- **WHEN** an original the preview names cannot be read
- **THEN** it stays and is named with the reason

#### Scenario: A note named like the beginning of a source

- **GIVEN** the source `Report #3.pdf` and a note `Report.md` no entry was made from
- **WHEN** the folder is forgotten with its originals
- **THEN** the source goes and the note stays, also where the source was deleted before

#### Scenario: A note beside a source that is gone

- **GIVEN** the source `scan.pdf` was deleted and a note `scan.pdf.md` lies in the folder
- **WHEN** the folder is forgotten with its originals
- **THEN** that note stays

#### Scenario: A source named through a link

- **WHEN** an entry names its source by a link that leads to a file of the folder
- **THEN** the link and the file stay, and the preview names both and says to remove them by hand

### Requirement: A folder is forgotten in two steps

The preview SHALL write nothing and SHALL give the counts for each kind, what stays and why, its count, and a hash of the plan. The confirmation SHALL need that hash, trace again and refuse when the plan is another one.

#### Scenario: A write in between

- **WHEN** a signal that cites the folder arrives after the preview
- **THEN** the confirmation is refused, nothing is removed, and a new preview lists the signal

#### Scenario: Another set of the same size

- **WHEN** one entry left and another came
- **THEN** the confirmation is refused

#### Scenario: A source taken in again

- **WHEN** a file of the folder is taken in again after the preview
- **THEN** the confirmation is refused

#### Scenario: A crash

- **WHEN** the process dies while it removes
- **THEN** each entry is either whole or removed, and the next preview holds exactly the rest

### Requirement: The output says what a forget does not do

The output SHALL say that words stay in the store's files until compaction, that the recovery point does not hold the store's records, and which part of the store could not be read. With such a part the command SHALL not confirm a folder.

#### Scenario: A partition that cannot be read

- **WHEN** one partition cannot be read
- **THEN** the confirmation is refused and names it
