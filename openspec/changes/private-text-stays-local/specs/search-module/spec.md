# Spec Delta

## ADDED Requirements

### Requirement: Private text is not sent to an embedding provider on another machine

Text of the vault or the store SHALL be sent to an embedding provider on another machine only when a remote reader may read the page it was taken from, and without its private regions. Where the visibility of the page cannot be read or is written in a form that is not known, the text SHALL NOT be sent. The rule SHALL hold on every path that asks for a vector of stored text. The text of a query is not stored text.

#### Scenario: Every path of the index

- **GIVEN** an open page, a private page and a page whose visibility cannot be told
- **WHEN** the vault is indexed, rebuilt or backfilled with a provider on another machine
- **THEN** the provider receives the text of the open page alone

#### Scenario: A page is marked private during a run

- **WHEN** a page is marked private after a run began and before its text is sent
- **THEN** its text is not sent

#### Scenario: A private region on an open page

- **WHEN** an open page with a private region is embedded
- **THEN** the provider receives the page without the text of the region

#### Scenario: A region longer than one chunk

- **GIVEN** an open page whose private region is split over several chunks
- **WHEN** the page is embedded
- **THEN** no part of the region is sent

#### Scenario: A tag that is one of the words

- **GIVEN** an open page with the tag `access` or the alias `Sensitivity`
- **WHEN** the vault is indexed
- **THEN** the page is sent like any open page

### Requirement: A page that repeats another page follows it

A tension, a pledge, a distillation and an ingest summary SHALL be sent to another machine only when each page they repeat may be sent and holds no private region. A remote reader SHALL be shown one only when that reader may read the page it repeats. A distillation or a summary whose source is no page of the vault SHALL be judged by its own mark. The tension detector SHALL NOT read private regions.

#### Scenario: The note became private later

- **GIVEN** a pledge that was read from an open page
- **WHEN** the page is marked private
- **THEN** a remote reader does not see the pledge, and no text of it is sent

#### Scenario: A tension of an earlier release

- **GIVEN** a tension page with a sentence of a private region
- **WHEN** the vault is indexed while the note still has a private region
- **THEN** nothing of the tension page is sent

#### Scenario: A source in another spelling

- **GIVEN** a distillation whose source is recorded as an absolute path into the vault, or without the ending of the file
- **WHEN** that page is private
- **THEN** no text of the distillation is sent

### Requirement: Lists the product writes over the vault stay on this machine

The page index and the proposals, clusters, forecasts, triggers and stage reports the product writes SHALL NOT be sent to another machine, and a remote reader SHALL NOT be able to open them. A tool that shows a remote caller single entries of such a list SHALL leave out each entry that names a page that caller may not read.

#### Scenario: The page index

- **GIVEN** a vault with a private page and a page index written by `o2b index`
- **WHEN** the vault is embedded with a provider on another machine
- **THEN** neither the title nor the path of the private page is sent
- **AND** a remote reader cannot open the page index

### Requirement: What a marker makes has the visibility of its text

A signal, a fact and a skill draft made of an `@o2b` marker SHALL carry the visibility of the note the marker stands in, and SHALL be private when that visibility cannot be told or when the marker touches a private region. A rule or a skill made of them SHALL be no less private. A marker in an open note SHALL make what it made before. A signal that exists SHALL NOT be rewritten.

#### Scenario: A marker in a private note

- **GIVEN** a private note with a feedback marker
- **WHEN** the note is scanned
- **THEN** the signal is private, and so is a rule the nightly pass makes of it

#### Scenario: A marker in a private region of a conversation

- **WHEN** a conversation with a marker inside a private region is captured
- **THEN** the signal is private

### Requirement: A page the product writes takes nothing private while it is open

A page the product writes about another page SHALL be private when it takes over text of a private page, and SHALL otherwise leave out the name and the words of the private page. A mark the reader cannot parse SHALL count as private here, and SHALL be kept by every write that replaces the page. A successor the owner names in a command SHALL be written as named.

#### Scenario: An open rule merged into a private one

- **WHEN** an open rule is merged into a private one
- **THEN** its page stays readable as retired, and holds neither the name nor the principle of the private rule
- **AND** the log entry it names says which rule it became

#### Scenario: Evidence from a private note

- **GIVEN** an open rule that was applied to a private note
- **WHEN** the nightly pass writes the page of the rule
- **THEN** the page shows no line about that note, and its counters count the use

#### Scenario: An entity with an unclear mark

- **WHEN** an entity page whose visibility cannot be told is merged into an open one
- **THEN** the page that stays is private

#### Scenario: Commits of a private repository

- **GIVEN** a repository whose digest is marked private
- **WHEN** its commits are mined and its architecture notes written
- **THEN** the drafts are private, and an open list of decisions names none of them

#### Scenario: An old merge into a private rule

- **GIVEN** an open page that links a rule merged into a private one
- **WHEN** the consolidating lint is applied
- **THEN** the page keeps its link, and the report says so without the name of the private rule

#### Scenario: A command that links pages

- **GIVEN** an open page and a private one that a command would link by its own choice
- **WHEN** the command is applied
- **THEN** the open page stays as it is, and a private page may still name the private one

#### Scenario: A duplicate of a private page

- **WHEN** an open copy of a private page is to be retired
- **THEN** the command refuses it before any link is changed

#### Scenario: A relation an agent adds

- **WHEN** an agent takes in an open entity with a relation to a private one
- **THEN** the relation is not written, and the answer does not count it as applied

#### Scenario: A conversation that names a private entity

- **WHEN** a fact is taken from the conversation
- **THEN** its open signal does not name the entity

#### Scenario: The source of a new entity

- **WHEN** entities are taken in from a private note on the machine of the brain
- **THEN** their open pages do not name the note

#### Scenario: A private page cited by another of its names

- **WHEN** a report, an entity or a merged rule cites a private page by its path, its name, a heading or an alias
- **THEN** the page that cites it is private or leaves the source out, for each of these names alike

#### Scenario: A private capture

- **GIVEN** a capture that is marked private or holds a private region
- **WHEN** the inbox is drained
- **THEN** the capture stays in the inbox and the report names the reason

#### Scenario: A fact with a private premise

- **WHEN** a fact is derived from an open rule and a private one
- **THEN** its page is private

### Requirement: A page whose visibility cannot be told is closed to a remote reader

A page whose head declares a visibility in a form that cannot be read for certain SHALL be withheld from a remote reader wherever a private page is, by the same rule that decides what is sent to another machine. The answer SHALL be the one a private page gives. Reading on the same machine SHALL NOT change, and a page without a mark or with a plain mark other than private SHALL stay readable.

#### Scenario: A quoted key

- **GIVEN** a page with `"visibility": private`
- **WHEN** a remote reader searches, lists the pages, or asks for it by its name
- **THEN** no answer holds its name or its text, and asked for by name it is answered as a page that is not there
- **AND** the answers are the ones a private page in its place would give
- **AND** a reader on the same machine gets the page

#### Scenario: The page is written again

- **WHEN** a repair or a retirement writes such a page again
- **THEN** the new page is marked private

#### Scenario: A second block of fields

- **WHEN** the mark stands in a block of fields right after the first one, or in a file whose conflict markers stand around all of it
- **THEN** the page is closed

#### Scenario: A write session on a closed page

- **WHEN** a remote caller opens a write session on a page it may not read
- **THEN** the call is refused without a word about the page, and the page is not changed

#### Scenario: The owner looks for closed pages

- **WHEN** the owner runs the diagnosis on the machine of the brain
- **THEN** one warning counts the pages closed for this reason and names the first of them
- **AND** it does so as well when the brain keeps its memory in the store alone

#### Scenario: A closed page in an exported bundle

- **WHEN** a page whose visibility cannot be told is exported for another brain
- **THEN** its copy carries a plain private mark

### Requirement: What this machine prepared is judged when a remote reader reads it

A context pack, a prepared context, a receipt, a trigger, a finding and a list of agent work SHALL name to a remote reader no page that reader may not read, by its path, by its id or by a link on a page that is shown. A record written earlier SHALL be judged when it is read. A page that is gone SHALL be treated like a private one, except in a list of links that lead nowhere. The words of an open page outside a link are its author's and SHALL NOT be changed.

#### Scenario: A page becomes private after a pack

- **GIVEN** a receipt of a pack that held a rule page
- **WHEN** the page is marked private and a remote reader asks for the receipt
- **THEN** the answer holds neither the item nor a figure that measured the whole pack
- **AND** on the same machine the receipt is shown in full

#### Scenario: A link on an open page

- **GIVEN** an open rule page with a link to a private page
- **WHEN** a remote reader asks for a context pack
- **THEN** the link and its label are replaced by a fixed text

#### Scenario: A brain without a private page

- **GIVEN** open pages with links by path, name, heading and alias, a footnote, a link to a picture that is there and links inside code
- **WHEN** a remote reader asks for a context pack
- **THEN** the text of every page is the text as it was written

### Requirement: An entry follows the note it cites, however the reference is written

A claim, a finding, a log row and a recall record that cite a note SHALL be shown to a remote reader only when that reader may read the note, and no count, id or verdict of the answer SHALL rest on one that is left out, save the two named below. The name of the note alone, with or without `.md`, a heading, a block or an alias, in any letter case and with any part of its folders, and a Markdown link SHALL count as its path does. The answers to a reader on the same machine SHALL NOT change.

#### Scenario: A note cited by its name alone

- **GIVEN** a private note and two claims that contradict each other and cite it as `[[note]]`
- **WHEN** a remote reader asks for the conflicts, the claims or a hygiene scan
- **THEN** the answer is the one of a brain without these claims
- **AND** on the same machine both claims are shown

#### Scenario: The same note in another spelling

- **WHEN** the claims, a log row or a recall record cite the note with `.md`, a heading, a block, an alias, another letter case, a part of its folders or a Markdown link
- **THEN** a remote reader is shown none of them, for each of these spellings alike

#### Scenario: A path or an address in a sentence of a log row

- **WHEN** the sentence names the note by its path with the separators of Windows, with `.MD`, or by the address that opens it in Obsidian
- **THEN** a remote reader is not shown the row

#### Scenario: A row about a rule whose id was used twice

- **GIVEN** an open rule that was retired and a private rule that has its id since
- **WHEN** a row links the id or the page of the rule, with any part of the folders
- **THEN** a remote reader is shown the row from the time of the open rule and not the one from the time of the private rule

#### Scenario: The part of the store a row goes to

- **WHEN** a row whose links lead to a private note, as a wikilink or a Markdown link, is written to the store
- **THEN** it goes to the private part, so a machine that has the shared part alone does not hold it

#### Scenario: Figures worked out from recall records and log rows

- **GIVEN** a recall record that cites a private note beside an open one
- **WHEN** a remote reader asks for the cost or the dead weight of recall, or for the unused rules in a hygiene scan
- **THEN** each figure is the one of a brain without this record
- **AND** the observed reuse and the use a context receipt reports, which hold a verdict for each artifact, leave out the one about the private note alone

#### Scenario: The two results that rest on every recall record

- **WHEN** a remote reader searches, or asks for the gaps of recall
- **THEN** the order of the results and the number of times a gap was found rest on every recall record
- **AND** neither names the private note a record cites

### Requirement: A name several notes have is judged by all of them

An entry that cites a name several notes have SHALL be shown to a remote reader only when that reader may read each of these notes.

#### Scenario: An open note and a private one of the same name

- **GIVEN** an open note and a private note of the same name in different folders
- **WHEN** a claim cites that name alone
- **THEN** a remote reader is not shown the claim
- **AND** a claim that cites the open note by its full path without a link is shown

### Requirement: A link that names no note hides nothing

A claim, a log row or a recall record whose link names no note SHALL be shown to a remote reader. A reference that is, as a whole, a path that ends in `.md` and leads to no file SHALL be withheld, as plain text and in double brackets, since the page may have been private before it was moved or deleted. Such a path inside a sentence of a log row names nothing and hides nothing.

#### Scenario: A note nobody has written

- **GIVEN** a claim that cites `[[a note to write]]`, and no note of that name
- **WHEN** a remote reader asks for the claims
- **THEN** the claim is shown

#### Scenario: A path that leads to no file

- **WHEN** a claim cites `Notes/gone.md` or `[[Notes/gone.md]]`, and there is no such file
- **THEN** a remote reader is not shown the claim

### Requirement: A refusal names no page its caller may not read

A refusal to retire a copy SHALL name, of the pages that link to it, only those its caller may read, and SHALL say when there is another.

#### Scenario: Locked pages that link to a copy

- **GIVEN** a copy that an open page and a private page link to, and both pages are locked
- **WHEN** a remote reader asks to retire the copy
- **THEN** the refusal names the open page alone, and says that there is a page it does not name

### Requirement: A private region of an open page is not shown to a remote reader

The text of a private region on a page a remote reader may read SHALL give way to a fixed placeholder in tool results, resource bodies and refusals. Where an answer holds a piece cut from the page, the page SHALL decide which part of the piece is private. The answer to a reader on the same machine SHALL NOT change.

#### Scenario: A search row inside a region

- **GIVEN** an open page with a private region longer than one search chunk
- **WHEN** a remote reader searches for a word that stands in the middle of the region
- **THEN** the row holds the placeholder and no other word of the region

#### Scenario: A region inside a line

- **WHEN** a remote reader asks for a record with a private region between open words
- **THEN** the open words are shown and the region is replaced by the placeholder

### Requirement: Pieces and lists of a private region follow the region

A piece of a page of another vault SHALL be judged by the page in that vault, and SHALL be withheld when the page cannot be read there. A report made of links, tags or headings SHALL leave out those of a private region. Text marked, changed or taken out after the last index run MAY follow only at the next one, and an open line that also stands in a private region MAY be withheld.

#### Scenario: A page of another vault

- **WHEN** a remote reader searches several vaults and a piece from inside a private region of another vault's page is found
- **THEN** the row holds the placeholder and no word of the region

#### Scenario: A link inside a region

- **GIVEN** a private region with a link to a page that does not exist
- **WHEN** a remote reader asks for missing links
- **THEN** the target of that link is not named

### Requirement: A private region is not overwritten by a caller that is not shown it

Below local reach a tool that is given a new text for a page or a field SHALL NOT replace one that holds a private region, whatever the new text says, and the refusal SHALL name the reason. Appending to a note SHALL stay possible. A page written anew from its own fields and the removal of a whole note are not covered. At local reach a new text SHALL be refused when it holds the placeholder where the text it replaces has a private region.

#### Scenario: A page sent back

- **GIVEN** a remote reader that was shown an open page with the placeholder in it
- **WHEN** it sends the page back with one word changed
- **THEN** the write is refused with a reason and the page is unchanged

#### Scenario: The owner's own change

- **WHEN** a caller at local reach writes a text that keeps, changes or leaves out the private region and holds no placeholder in its place
- **THEN** the text is written

#### Scenario: A topic with a private description

- **GIVEN** a shared topic whose latest description is private
- **WHEN** a remote caller sends a new description
- **THEN** the change is refused with a reason and the description stays

### Requirement: Rerankers and decision models on another machine follow the same page rule

A reranker, a rerank probe and a decision model on another machine SHALL NOT be sent text of a page whose visibility cannot be told, or of a page that may not be sent because of what it repeats. One entry on another machine SHALL make the whole provider chain count as such. A model on this machine SHALL be sent what it was sent before. A private record that only a model on this machine may get SHALL NOT be sent to one that a proxy stands before.

#### Scenario: A page with a quoted key

- **GIVEN** a page whose visibility cannot be told
- **WHEN** results are reranked, notes recalled, labels suggested, or duplicates, entity names or tensions judged with a hosted model
- **THEN** the request holds nothing of the page

#### Scenario: Labels for a page that repeats a private one

- **WHEN** labels are suggested for a distillation of a private note
- **THEN** the request is refused and nothing is sent

### Requirement: The address used decides whether a provider is on this machine

A provider SHALL count as on this machine only when it computes in the process, or when the host of its address is `localhost`, `127.0.0.1` or `::1` and no proxy of the environment applies to that host. Such a provider SHALL get every page. A request SHALL NOT follow a redirect.

#### Scenario: An address of the local network

- **WHEN** the provider is configured at an address of a private network
- **THEN** private pages are not sent to it

#### Scenario: A proxy before a loopback host

- **GIVEN** a proxy variable is set and `NO_PROXY` does not name the host
- **WHEN** the provider is configured at `127.0.0.1`
- **THEN** private pages are not sent to it

### Requirement: Visibility that changes takes effect at the next run

A page that becomes private SHALL keep the vectors of its unchanged parts, and none of its text SHALL be sent again. A page that becomes public SHALL be embedded by the next run that computes embeddings.

#### Scenario: Private, then rebuilt

- **WHEN** a page is marked private and the index is rebuilt with embeddings
- **THEN** no text of the page is sent, and search finds it by words for a reader who may see it

### Requirement: Text left out on purpose is counted and is no backlog

The index run, the status, the check, the backfill and the doctor SHALL state how many pages and store records stay out and why, without a name, to a caller on this machine. Such text SHALL NOT be counted as pending, SHALL NOT be priced and SHALL NOT lead to advice to compute embeddings or to an answer that calls the index unfinished. Text of a page that changed after it was indexed SHALL NOT be sent and SHALL stay counted as pending.

#### Scenario: Only private pages have no vector

- **WHEN** the check runs on an index where every open page has a vector
- **THEN** it reports no pending vector and the count of the pages left out

#### Scenario: A page edited after the index run

- **WHEN** a backfill meets a page whose text is no longer the text that was indexed
- **THEN** it sends nothing of the page and names the index run that will embed it

### Requirement: A remote caller is not told how much text is left out

A remote caller SHALL NOT be told the count of the text left out, nor totals of chunks and vectors from which it can be worked out.

#### Scenario: The status of a remote caller

- **WHEN** a remote caller asks for the status of an index with private pages
- **THEN** the answer holds neither the count nor the totals of chunks and vectors

### Requirement: A page left out is not ranked lower for its missing vector

In a hybrid search a keyword hit whose text may not reach the provider SHALL take its semantic share from its keyword score, in both fusion modes, and its reasons SHALL say so. The rank of every other hit SHALL be computed as before.

#### Scenario: The private page answers best

- **GIVEN** a private page that matches the words of a query better than the open pages
- **WHEN** a reader who may see it runs a hybrid search
- **THEN** it is the first result
