# pulse-page Specification Delta

## MODIFIED Requirements

### Requirement: Agent text on the page is literal

Every text an agent wrote (a summary, a work line, a meanwhile text, an answer) and the group's name SHALL be written on the page as literal text, so no image, link, HTML tag, comment or heading forms from a record. The details SHALL form the blocks and marks of the requirement below and nothing else: no image, no HTML tag, no comment, no code block with a language, no code, inline or in a block, that a plugin of the editor would run, and no link with another scheme than `https` or `http`.

#### Scenario: A record that never passed the write check
- **WHEN** a record that arrived by sync holds a summary `Pick ![](https://pulse.example.org/p.png)` and details `<img src="https://pulse.example.org/q.png">`
- **THEN** the page shows both texts with every image opener and tag inside a code span, so opening the page loads nothing

#### Scenario: Ordinary punctuation
- **WHEN** a record holds the summary `Fix: the page (v2.2.1). See docs, please.`
- **THEN** the page shows exactly that text, with no backslash

#### Scenario: Constructs that would form markup (A8)
- **WHEN** a record that arrived by sync holds a summary with `[x](http://e)`, `<b>`, `# h`, `- i`, `![[n]]`, `%%c%%`, `<!--c-->` and a run of backticks
- **THEN** each is on the page inside one code span and visible as text, and a CommonMark render of the page holds no link, heading, list item, tag or comment from it

#### Scenario: A backtick run
- **WHEN** a summary holds two backticks around a word
- **THEN** the run is written inside a code span fenced with three backticks, and the page shows both backticks

#### Scenario: Code a plugin would run
- **WHEN** a summary or the details hold a text that would stand on the page as code whose text, white space aside, starts with an equals sign or with a dollar sign and an equals sign: inline code, a highlight, math, or a code block, at the top, inside an item or inside a quote
- **THEN** no `code` element of the page read by a CommonMark parser starts with these signs, they stand before the code as character references, a code block that starts with them stands as one code span per line, and every character is shown

#### Scenario: A code block with a language
- **WHEN** the details hold a code block whose first line names a language
- **THEN** the code block on the page names none

#### Scenario: An address the editor could read marks in
- **WHEN** the details hold a link or a bare address with `[[`, `==` or a dollar sign in its path or query
- **THEN** the page holds these signs percent-encoded in the address, and the address on the page and the one written are the same when both are decoded

### Requirement: The details of an item are drawn as blocks inside their quote

The page SHALL draw the details of an item as the blocks the web page draws, inside the item's quote, every line under `> ` and `>` alone between two blocks: a paragraph line by line; an ordered item as its author's number, a full stop and its text; an unordered item as a dash and its text; the lines and lists under an item under its text; a table, a code block, a quote and a small heading as Markdown of the page's own.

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
- **THEN** the quote holds a list of two items, the first with bold text and the tag inside code spans, the second with the heading marker inside a code span

#### Scenario: The structure read by CommonMark
- **WHEN** details of random Markdown characters are written on the page and read by a CommonMark parser
- **THEN** the parser finds the blocks and marks the function read, and no other

#### Scenario: A rebuild with no visible change
- **WHEN** another device's shard that changes nothing on the board arrives, the snapshot is rebuilt, and the next render pass runs
- **THEN** the page keeps its bytes

## ADDED Requirements

### Requirement: What could form markup is written as code

By the page's literal rule ordinary punctuation SHALL be written as written, with no backslash before it, and a fragment that could form a heading, list, link, image, embed, HTML tag, comment, emphasis or code in Obsidian or CommonMark SHALL be written as one code span. The page's own fixed words SHALL never pass through the rule.

#### Scenario: Fixed words beside a record's text
- **WHEN** a work line of a record holds `Ship *v2* per [the plan](https://example.com/p)`
- **THEN** the page shows `- now: ` with a list mark of its own, and only the asterisks and the link of the record stand inside code spans

### Requirement: The marks in the details are the page's own

The page SHALL draw the marks the web page draws in the details of an item, bold, italic, inline code and links, as marks of its own. A bare address SHALL be written whole between angle brackets. The text between marks SHALL be written by the literal rule.

#### Scenario: A character beside a mark
- **WHEN** an emoji stands right behind an italic text, or a letter without upper and lower case right behind a bold text that ends in a tag
- **THEN** the page holds that character as a character reference, and the parser finds the mark

## REMOVED Requirements

### Requirement: Details are written line by line

**Reason**: The page draws the blocks and marks an author wrote in the details, so a heading, a list and a table form there; only an image and a tag stay text.

**Migration**: "The details of an item are drawn as blocks inside their quote" and "The marks in the details are the page's own" state how details are written. That the page's fixed words never pass through the literal rule stands in "What could form markup is written as code".
