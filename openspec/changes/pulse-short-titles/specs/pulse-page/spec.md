# pulse-page Specification Delta

## MODIFIED Requirements

### Requirement: Agent text on the page is literal

Every text an agent wrote (a summary, a work line, a meanwhile text, an answer) and the group's name SHALL be written on the page as literal text, so no image, link, HTML tag, comment or heading forms from a record. The details SHALL form the blocks and marks of the requirement below and nothing else: no image, no HTML tag, no comment, no code block with a language, no inline code a plugin of the editor would run, and no link with another scheme than `https` or `http`.

#### Scenario: A record that never passed the write check
- **WHEN** a record that arrived by sync holds a summary `Pick ![](https://example.com/p.png)` and details `<img src="https://example.com/q.png">`
- **THEN** the page shows both texts with every image opener and tag inside a code span, so opening the page loads nothing

#### Scenario: Code a plugin would run
- **WHEN** the details hold inline code that starts with an equals sign or with a dollar sign and an equals sign, or a code block whose first line names a language
- **THEN** the code span on the page starts behind these signs, which stand before it as character references, and the code block names no language

### Requirement: The details of an item are drawn as blocks inside their quote

The page SHALL draw the details of an item as the blocks and marks the web page draws, inside the item's quote, every line under `> ` and `>` alone between two blocks: a paragraph line by line; an ordered item as its author's number, a full stop and its text; an unordered item as a dash and its text; the lines and lists under an item under its text; a table, a code block, a quote and a small heading as Markdown of the page's own; bold, italic, inline code and links as the page's own marks. A bare address SHALL be written whole between angle brackets. The text between marks SHALL be written by the literal rule.

#### Scenario: Options written on one line
- **WHEN** an item's details are one line with an intro, seven options written "1) ... 2) ..." up to "7) ..." and a closing sentence
- **THEN** the quote holds the intro, an empty quote line and seven lines "> 1. ..." to "> 7. ...", the closing sentence on the seventh

#### Scenario: A date that starts with a number
- **WHEN** the details are "1. 5 May 2026" or "01. 02. 2026"
- **THEN** the quote holds one paragraph with the text as written, since a list needs two items

#### Scenario: The author's numbers and markers
- **WHEN** the details hold the lines "3) third" and "7) seventh", a blank line, and the lines "* a star" and "• a bullet"
- **THEN** the quote holds "> 3. third", "> 7. seventh", ">", "> - a star" and "> - a bullet", and no backslash

#### Scenario: Marks and markup inside an item
- **WHEN** the details hold the line "- **bold** <b>x</b>" and the line "- # h"
- **THEN** the quote holds a list of two items, the first with bold text and the tag inside code spans, the second with the heading marker inside a code span

#### Scenario: The structure read by CommonMark
- **WHEN** details of random Markdown characters are written on the page and read by a CommonMark parser
- **THEN** the parser finds the blocks and marks the function read, and no other

#### Scenario: A rebuild with no visible change
- **WHEN** another device's shard that changes nothing on the board arrives, the snapshot is rebuilt, and the next render pass runs
- **THEN** the page keeps its bytes
