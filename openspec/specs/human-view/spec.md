# human-view Specification

## Purpose

The human view is the small set of readable Markdown pages a person actually wants from the brain, written to a folder of the user's choice so any Markdown viewer, Obsidian included, can show them on any device without indexing machine data.

## Requirements

### Requirement: Configurable target
The human view SHALL be written to a configurable folder: a folder inside the vault, any other folder, or none. With no target, the brain SHALL work fully and write no pages.

#### Scenario: No target
- **WHEN** no human-view target is configured
- **THEN** no page is written anywhere, and every brain operation still works

#### Scenario: Vault target
- **WHEN** the target is a folder inside the vault
- **THEN** Obsidian shows the pages, and no other brain file exists in the vault

### Requirement: Fixed page set
The view SHALL contain: a page about the owner as a person (`about-me.md`), a page of every confirmed rule (`rules.md`), a weekly history in plain language, decisions, reports and source summaries, and topics. Raw signals, log events, ledgers, metrics, caches and agent context digests SHALL NOT appear in the view.

#### Scenario: Machine data excluded
- **WHEN** the view is rendered on an install with thousands of signals and log events
- **THEN** the view holds pages from the fixed set only, and none of them is a raw signal, log file or ledger

### Requirement: About me is about the person
The owner's words set the page's purpose: "about-me must hold exclusively about-me, something like a SOUL.md: my preferences (not project ones), tone, information about me and so on. It is categorically forbidden to have information about projects there (the only exception may be naming personal projects as a part of life, as in a resume)." `about-me.md` SHALL show only the confirmed rules whose subject is the person (`rule-subject` record, `about: person`), never a rule about a project, about the environment (a tool, a model, an account, a machine) or not yet classified, and never one held back by the check. It SHALL show them in sections by facet with fixed English headings (who the owner is, how to talk to them, how they work, personal projects), the strongest first in each section (the owner's own words, then confidence, then applied count, then the newest confirmation), at most `view.about_me_limit` rules (default 40), and end with one line naming how many more rules about the person exist and where. Its introduction SHALL say in two fixed sentences what the page is and that deleting a line retires the rule.

#### Scenario: A project rule stays off About me
- **WHEN** a confirmed rule is classified as about a project, or is not classified
- **THEN** it is on `rules.md` under its project (or under "Not yet classified") and not on `about-me.md`

#### Scenario: More rules than the cap
- **WHEN** the store holds more rules about the person than `view.about_me_limit`
- **THEN** `about-me.md` shows the strongest ones up to the limit and its last line names how many more are on `rules.md`

### Requirement: Every rule on one page
`rules.md` SHALL show every confirmed rule once, grouped by whom it is about (the person, each project by name, the environment, not yet classified) and then by subject, the heading of a subject folded for display only (case, separators, a small table of synonyms). The rules about the person held back from `about-me.md` SHALL be listed under a fixed heading with the reason. A rule an agent recorded and no use was recorded for SHALL carry the mark "not yet seen in use". A reworded or deleted line SHALL change or retire the rule, as on `about-me.md`, and the marks the page adds SHALL not become part of the rule.

#### Scenario: A rule about a project
- **WHEN** a confirmed rule is about a project the store names
- **THEN** `rules.md` shows it once, under the name of that project and there under its subject

#### Scenario: A rule nobody has used
- **WHEN** an agent recorded a rule and no use of it was recorded
- **THEN** its line carries the mark "not yet seen in use", and an edit of the line does not make the mark part of the rule

### Requirement: Whom a rule is about is enforced
A rule recorded as about the person SHALL be refused at write time when it names a project the store knows or holds the shape of a repository, a path, a link, a branch, a command line, a version or a file name, with the reason and the right way to record it, and the refusal SHALL be counted as a strike against the identity the server answers for, never a name the call states. The check SHALL read the rule's words with invisible characters dropped and a link or path broken by a line closed up, and SHALL find a project written with any separators between its words; it SHALL NOT refuse a date, plain words in backticks, an identity rule's one site or profile link, or a two-letter word that is not written as the project writes it. A personal project the store knows SHALL stand only with the owner's own sentence naming it. At a reach that withholds the private partition the checks SHALL read shared data only, and no answer or refusal SHALL name a private rule or project. A later check SHALL hold back a person rule that names a project learned since: it leaves `about-me.md` at the next render, is listed on `rules.md` with the reason, and counts a strike. From `rules.strike_limit` strikes within 30 days (default 3), an agent's rules about the person SHALL be accepted only with the owner's own sentence in `raw`: a few words restating the rule, not the rule copied, and words of an owner's turn of the session where its log can be read. The owner's own classification, the owner's words (a rule's wording, `raw`, a rewording of a held-back rule, which ends the hold) and a removed rule SHALL never be checked, held back or counted, and nothing SHALL be deleted or retired by these checks. `rules.strike_limit` SHALL be the owner's setting.

#### Scenario: A person rule naming a project
- **WHEN** an agent records a rule about the person that names a project the store knows
- **THEN** the write is refused with the reason, no rule is written, and the agent's strike count grows by one

### Requirement: Small and stable file count
The number of files in the view SHALL grow with topics, reports and weeks, not with signals or events. Re-rendering with no new content SHALL change no file.

#### Scenario: Idle render
- **WHEN** the view is rendered twice with no new records in between
- **THEN** no file's bytes or modification time change

### Requirement: Plain Markdown
Pages SHALL be plain Markdown readable in any viewer, without YAML frontmatter and without links that only resolve in Obsidian. Machine identifiers needed to map a page back to the store SHALL sit in one HTML comment line. The task board's family files (`board.md`, the project pages and the card notes) SHALL instead carry YAML frontmatter, because the Kanban plugin and Bases need it, and SHALL be identified by it instead of the leading comment; every other page keeps this rule.

#### Scenario: Read in a generic viewer
- **WHEN** a page is opened in a plain Markdown viewer
- **THEN** it renders with no frontmatter block and with working relative links

#### Scenario: A board family file carries frontmatter
- **WHEN** the view writer renders `board.md` with the vault board on
- **THEN** the file opens with YAML frontmatter naming it a view of this store, and has no leading view comment, while every other page of the view still has no frontmatter and opens with its comment line

### Requirement: Pages link by meaning
Pages SHALL link one another only by what they share, with relative Markdown links that resolve to a page the render writes, derived from records with no model: a topic page SHALL link the history weeks that show its records (the newest eight, then a count); a history week SHALL link the shared topics whose records it shows (the ten with the most lines on the week, then a count) and the nearest earlier and later weeks that have a page; each decisions page SHALL close with one line per topic that holds a decision it shows (the ten with the most decisions there, then a count), without changing its decision lines or their month order; a topic SHALL link another topic only where a `link` record says so. About me and the rules page SHALL link no topic, and no page SHALL list every topic. These lines SHALL be fixed: an edit of one SHALL write no record, and the next render SHALL write it again, with the blank lines around them when a section was deleted whole. A line the user adds inside such a section SHALL be kept and anchored to the section's heading, never to a link line that leaves when the records change. A link's text SHALL escape brackets. A re-render SHALL be enough to add them to existing pages, with no record but the view's own.

#### Scenario: A notes application draws the graph
- **WHEN** a view of several projects' topics over eight weeks is opened in a notes application
- **THEN** every link resolves, no file is named `topic.md` or `archive.md`, every active topic has at least two edges, and no page but a busy week links more than twelve pages

#### Scenario: A link line edited
- **WHEN** the user rewords or deletes a week link on a topic page
- **THEN** no record is written, and the next render writes the line again

#### Scenario: A week of many topics
- **WHEN** a history week shows records of thirty topics
- **THEN** its page links the ten topics with the most lines there and says how many more there are

### Requirement: A hub page per project
The view SHALL render one hub page per project key a shared topic belongs to (a scope that keys to nothing SHALL make no hub), `hubs/<project key>.md` (a key Windows reserves as a device name taking `-project`; a project whose name an older project's hub already has, also where the file system ignores case, taking `-2`, `-3`; no topic page or topic archive page SHALL take a hub's name): the project's living topics (active, waiting, blocked, on hold), newest activity first, then its dormant topics and those done or closed in the last six weeks (by the time of the closure), each linked with its status and the day of its last activity; the decisions its topics hold from the last four weeks, newest first, each linking the topic that holds it, and a link to every decision; and the history weeks its topics' records show, the newest eight, then a count. A topic page of a project SHALL link the project's hub, and a history week SHALL link the hubs of the topics it shows. A hub SHALL hold links and counts only, derived with no model from shared records: every line SHALL be fixed, and an idle render at the same clock SHALL change no byte.

#### Scenario: One click to the project
- **WHEN** the owner opens the newest history week
- **THEN** a feature topic touched that week is one click away and its project's hub one more, and the hub links back to the topic

### Requirement: Language of the view
The fixed words of the view (headings, introductions, labels) SHALL be English. Quoted source text (a rule, a note, a decision, a board answer) SHALL stay as written, in any language.

#### Scenario: A rule written in another language
- **WHEN** a rule was written in a language other than English
- **THEN** its line shows it as written, under an English heading

### Requirement: Human edits flow back
An edit the user makes to a view page SHALL be detected by the view writer before it rewrites that page, and recorded in the store as a human record. The last rendered text SHALL be kept in the store as the merge base. Pages that are summaries only (history, the user profile page) SHALL accept edits as corrections that the next render keeps.

#### Scenario: Edit overwritten by a racing render
- **WHEN** a sync tool that makes no conflict copies delivers a phone edit just before the writer renames a new version of that page
- **THEN** the writer finds the replaced bytes differ from its base, records them as a human edit, renders again, and the edit is in the page one render later

#### Scenario: User corrects a rule on the profile page
- **WHEN** the user rewrites a rule's wording on the profile page
- **THEN** the store gains a human record changing that rule, and the next render shows the user's wording

#### Scenario: A deliberate large edit
- **WHEN** the user deletes most of a page's rule lines in one edit
- **THEN** the render refuses it as a possible truncation, keeps it for recovery and names the owner's command `o2b view accept <page>`, which shows what the kept edit changes and, run with `--apply <id>`, stores exactly that edit, once: after it, or after a newer edit of the page, nothing is offered; a file cut short stays refused

### Requirement: Decisions page
`decisions.md` SHALL show one line per decision: the recorded decisions (a resolve's two events as one line), and the owner's answers to questions and approvals on the pulse board, "<day>: <item summary>: <answer>", grouped by project, texts as written. A withdrawn item and an item ended without the owner's words SHALL not be lines. A decision whose page was tombstoned or removed SHALL not show on `decisions.md`, on its year page or on its history week. The page SHALL hold the last 90 days by month, newest first, the older months on one page per year (`decisions/<YYYY>.md`). A deleted line SHALL hide it on the page, and a deleted or reworded line SHALL stay so when its decision moves to its year page; a deleted board answer changes nothing on the board.

#### Scenario: An old decision and an ended item
- **WHEN** one recorded decision is older than 90 days, and a question on the pulse board ended without the owner's words
- **THEN** the decision is one line on the page of its year and not on `decisions.md`, and the ended question is a line on neither

### Requirement: One view writer
Only the view writer device, named by a shared human settings record, SHALL write view pages. The first machine that migrates or initialises the store SHALL become the view writer, and only the user SHALL move the role. A move SHALL take effect only after the old writer records that it released the role, unless the user forces it because the old writer is unreachable. No other code or device SHALL write into the view folder.

#### Scenario: Render on another machine
- **WHEN** a machine that is not the view writer runs dream
- **THEN** it writes no view page, and its report names the view writer

#### Scenario: User moves the role
- **WHEN** the user runs the command to make the current machine the view writer
- **THEN** the previous writer records its release at its next catch-up, this machine starts rendering only after it has seen that release, and no page is written by both

#### Scenario: Forced move
- **WHEN** the old writer is unreachable and the user forces the move
- **THEN** this machine renders at once, the command warns about a possible extra render by the old writer, and the old writer stops at its first catch-up after the change

#### Scenario: The role moves to a machine with an earlier release
- **WHEN** the role moves to a machine whose release names topic pages by their day (`topics/<date>-<slug>/topic.md`)
- **THEN** that machine writes the dated pages beside the ones this release wrote, and once the role is back on this release the dated pages retire; the user is told to update the view writer's machine last and not to move the role to an earlier release

#### Scenario: Silent view writer
- **WHEN** the view writer has published nothing for 3 days
- **THEN** doctor on every machine reports it and names the command to move the role
