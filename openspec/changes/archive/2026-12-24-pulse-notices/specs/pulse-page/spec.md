# pulse-page Specification Delta

## MODIFIED Requirements

### Requirement: The page is written in the board language with the layout of the owner

The page SHALL be written in the board language: its title, its counts, every state and kind word, the label of the notices, the group name "Outside projects", the marks ("number is changing", "was", stale, waiting) and the notice line SHALL come from the language tables of `pulse-board`. The page SHALL have this layout: one header line of counts (waiting for the owner, news, blocking work, closed recently) and the time of the last change; the groups in the order of the board (`pulse-board`, "Every reader of the board follows the owner's order"), "Outside projects" shown as one line when empty; inside a group the open items that are not notices in number order, answered items that wait for the agent, one label line with the count of the open notices and every open notice under it, ordered by newest change first, work lines by session block, the three most recently closed items and a count of the rest. An open item line SHALL show token, state, kind, blocked or continuing, the name of the agent that raised it, since when, deadline, stale mark, the meanwhile line when present, and the details folded under the item; it SHALL NOT show a device id or a machine name. An open notice's line SHALL show token, kind, agent and since when, with its details folded under it, and no state word, no waiting word, no deadline and no stale mark. A group with no open notice SHALL have no label line. A closed item SHALL be one line: token, done or withdrawn with the date, kind, summary, the answer; no waiting state, deadline or stale mark; a notice that ended as done SHALL read as seen with the date. Nothing on the page SHALL be ordered by name or by activity.

#### Scenario: Groups in the order of first appearance (A10)
- **WHEN** four projects are first written in the order C, A, D, B, no order of the projects is set and the board holds an unadopted 2.2.0 group
- **THEN** the page shows C, A, D, B, the old group under its old label, then "Outside projects"

#### Scenario: A closed item on the page (A9)
- **WHEN** the board language is the user's language and the page holds a closed item
- **THEN** the closed item is one line in the user's language that does not say it is waiting and shows no deadline or stale mark

#### Scenario: No machine on an item line
- **WHEN** an item raised on another machine is shown
- **THEN** its line names the agent that raised it and holds no device id and no machine name

#### Scenario: Outside projects when empty
- **WHEN** nothing is outside projects and no order of the projects names it
- **THEN** the page shows one line "Outside projects" last

#### Scenario: The header counts news apart
- **WHEN** the board holds two open questions, three open notices, one blocked item among the questions and four closed items, with board language `en`
- **THEN** the header line reads "2 waiting for the owner, 3 news, 1 blocking work, 4 closed recently."

#### Scenario: The notices of a project under their label
- **WHEN** a project holds a question `osb3`, an answered approval `osb6` and the notices `osb1`, `osb2` and `osb5`, with board language `en`
- **THEN** the page lists `osb3`, then `osb6`, then one line "News: 3", then `osb5`, `osb2` and `osb1`, each notice line with its token, the word `notice`, its agent and since when, and no state word

#### Scenario: Every open notice is listed
- **WHEN** a project holds fifteen open notices
- **THEN** the page lists all fifteen under "News: 15", since nothing on the page opens on request

#### Scenario: A notice the owner ended
- **WHEN** the owner marked a notice seen on 2026-12-02, with board language `en` and then the user's language
- **THEN** its closed line starts with its token and reads "seen 2026-12-02", and in the user's language the same word with the date

#### Scenario: A page in the user's language
- **WHEN** the board language is the user's language and a project holds three open notices
- **THEN** the header counts them as 3 news in the user's language, the label line reads the label of the notices with 3 in the user's language, and the page holds no English fixed word

#### Scenario: A notice recorded with a deadline
- **WHEN** a notice that 2.3.1 recorded with a deadline is open
- **THEN** its line shows no deadline

#### Scenario: A notice of a silent agent
- **WHEN** a notice and a question were raised four days ago by an agent that has written nothing in the project since
- **THEN** the question's line carries the stale mark and the notice's line does not

## ADDED Requirements

### Requirement: Replaced notices are linked on the Markdown page

When an item on the Markdown page replaced open notices, its line SHALL be followed by a line naming their tokens (`Replaces: fx26, fx29` in the board language). In the closed tail, a notice ended by replacement SHALL read `replaced by <token>` with the date in the board language, never `seen`.

#### Scenario: Successor and replaced notice in English and in the user's language
- **WHEN** the Markdown page renders a successor `al3` that replaced `al1` and `al2`
- **THEN** `al3` is followed by the replaces line naming `al1, al2`, and `al1` in the closed tail names `al3` as its replacement with the date in both English and the user's language

### Requirement: The details of an item are drawn as blocks inside their quote

The page SHALL draw the details of an item as the blocks the web page draws, inside the item's quote: a paragraph's line under `> `; an ordered item as its author's number, a full stop and its text; an unordered item as a dash and its text; a further line of an item under the item's text; `>` alone between two blocks. The marker of a list item SHALL be the page's own, neither a code span nor behind a backslash. The text of every line and item SHALL be written by the renderer's rule.

#### Scenario: Options written on one line
- **WHEN** an item's details are one line with an intro, seven options written "1) ... 2) ..." up to "7) ..." and a closing sentence
- **THEN** the quote holds the intro, an empty quote line and seven lines "> 1. ..." to "> 7. ...", the closing sentence on the seventh

#### Scenario: A date that starts with a number
- **WHEN** the details are "1. 5 May 2026" or "01. 02. 2026"
- **THEN** the quote holds one paragraph with the text as written, since a list needs two items

#### Scenario: The author's numbers and markers
- **WHEN** the details hold the lines "3) third" and "7) seventh", a blank line, and the lines "* a star" and "• a bullet"
- **THEN** the quote holds "> 3. third", "> 7. seventh", ">", "> - a star" and "> - a bullet", and no backslash

#### Scenario: Markup inside an item
- **WHEN** the details hold the line "- **bold** <b>x</b>" and the line "- # h"
- **THEN** the quote holds a list of two items whose texts show every character, the emphasis marks, the tag and the heading marker each inside a code span, and CommonMark forms no emphasis, no tag and no heading from them
