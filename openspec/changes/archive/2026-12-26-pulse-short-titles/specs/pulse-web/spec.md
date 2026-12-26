# pulse-web Specification Delta

## MODIFIED Requirements

### Requirement: The page is one packaged document that inserts record text as text only

The page SHALL be one packaged HTML document with fixed inline style and script, no external font, script or request, which fetches `/board.json` and builds the page with DOM methods. Every string that comes from a record SHALL be inserted as text and never as markup, into a script or into an attribute that loads a resource or that runs code. Only a link in the details SHALL make an address of it. Without script the document SHALL say where the Markdown page is.

#### Scenario: Markup in every field (A18)
- **WHEN** `</script>`, markup with an event handler, an image address, Markdown and mixed right-to-left text are put into every record-derived field
- **THEN** the page shows each as literal text, apart from the blocks, marks and links of the details, runs nothing, makes no request outside its origin, and a token button copies only its token

#### Scenario: The same after a live update (A18)
- **WHEN** the board changes while the page is open and the new board holds the same texts
- **THEN** the rebuilt page shows them in the same way

#### Scenario: Without script
- **WHEN** the page is opened with scripts switched off
- **THEN** it says where the Markdown page is and makes no request but its own

### Requirement: The details of an item are read as blocks

One pure function SHALL read a details text as blocks. A blank line SHALL end a block, except between the two fences of a code block. Consecutive lines that start with one to three digits, `.` or `)` and white space SHALL form an ordered list whose items keep their author's numbers; consecutive lines that start with `-`, `*` or `•` and white space an unordered list. A line under an item SHALL continue that item as the scenarios name. Any other line SHALL belong to a paragraph.

#### Scenario: Lists written in lines
- **WHEN** the details hold the lines "3. third", "7. seventh" and "120. the last", a blank line, and the lines "- a dash" and "* a star"
- **THEN** the blocks are an ordered list whose items carry the numbers 3, 7 and 120, and an unordered list of two items, each item's text without its marker

#### Scenario: Paragraphs
- **WHEN** the details hold two lines, a blank line and a third line
- **THEN** the blocks are two paragraphs, the first of two lines

#### Scenario: A line under an item
- **WHEN** the details hold the line "1. Keep the key" and under it an indented line "it is in use"
- **THEN** the item holds both lines

#### Scenario: A list indented as a whole
- **WHEN** the details hold the lines "1. Keep the key" and "it is in use", both indented as far as the marker, and the line "2. Replace it" at that indent
- **THEN** the blocks are one ordered list of two items, and the second line is inside the first item

#### Scenario: Nothing is lost
- **WHEN** the blocks of a generated text of words, markers, numbers, marks and white space are joined again
- **THEN** the result is the text, apart from white space

### Requirement: The details of an item are drawn as paragraphs and lists

The page SHALL draw an item's details from their blocks with real elements. Every text of the record SHALL be a text node; an ordered block of one item SHALL be drawn as a paragraph, unless its number goes on from, or into, an ordered list of two or more. The page's script SHALL hold the same functions as the module, and a test SHALL hold the two to one table of cases.

#### Scenario: Options written on one line
- **WHEN** an item's details are one line with an intro, seven options written "1) ... 2) ..." up to "7) ..." and a closing sentence, and the owner opens the item
- **THEN** the page shows the intro as a paragraph and a numbered list of seven items one under the other

#### Scenario: A date that starts with a number
- **WHEN** an item's details are "1. 5 May 2026", "01. 02. 2026" or "1) only one marker"
- **THEN** the page shows one paragraph with the text as written

#### Scenario: Markup in the details
- **WHEN** the details are `<b>x</b> and ![a](x.png)`
- **THEN** the page shows those characters as text in one paragraph, and no element is built from them

#### Scenario: The script and the module
- **WHEN** the functions of the page's script and of the module read every text of the shared table of cases and a set of generated texts
- **THEN** both give the same blocks and the same marks for each

#### Scenario: A narrow screen, seen in a browser
- **WHEN** the page is opened 320 CSS pixels wide and an item's details hold a table of six columns, a code line of two hundred characters and a list item with one unbroken word of over a hundred characters
- **THEN** the table and the code scroll inside their boxes, the word breaks inside the item, and the page has no horizontal scroll

### Requirement: The description of details tells agents to write in lines

The description of `details` in the schema of `brain_pulse` SHALL say how many characters they hold, that lists, tables, links, bold, code, quotes and small headings are formatted, that a name with an underscore or an asterisk belongs in backticks, and that one option stands on one line, numbered for a choice. It SHALL stay within the cap of a property description.

#### Scenario: The schema
- **WHEN** the schema of `brain_pulse` is read
- **THEN** the description of `details` holds these rules, at most 168 characters long, and `auditToolDescriptions` reports nothing for the pulse tools

### Requirement: A moved item notifies its target project alone

When an item is moved to another project with `o2b brain pulse move`, the board document SHALL list it under its target project with `last_change.op` set to `moved`, and the browser notification rule SHALL raise one notification titled `Pulse: <target project>: moved` with the item's summary as body, cut to 120 characters at the end of a word with an ellipsis when it is longer, while the former project loses the row with no notification. The page SHALL show the whole summary. The page SHALL offer no control for moving an item.

#### Scenario: Item moved between projects
- **WHEN** item `al1` of project `alpha` is moved to project `beta`
- **THEN** the board document moves it under `beta` with `last_change.op` equal to `moved`, the notification rule emits title `Pulse: beta: moved` and body equal to the item's summary, and `alpha` raises no notification

#### Scenario: A long summary an earlier release stored
- **WHEN** an item whose summary has 400 characters is moved to another project while the page is open
- **THEN** the notification's body holds at most 120 characters and ends with an ellipsis behind a whole word, or inside a word that fills more than half of that room, and the item's row shows the whole summary

## ADDED Requirements

### Requirement: Marks inside a line are read at the edges of words

One pure function SHALL read a line of the details into text, code between backticks, bold between two asterisks, italic between single asterisks or underscores, and links. A mark SHALL open and close at the edge of a word only, except that bold MAY open and close beside a letter without upper and lower case, whose words may stand without spaces. A mark SHALL NOT reach over a line break. A mark with no partner SHALL stay text.

#### Scenario: Names and formulas
- **WHEN** the details hold `snake_case_name`, `__init__.py`, `*.ts and *.js`, `src/**/*.ts`, `2*3*4` or `a * b * c`
- **THEN** each is text as written

#### Scenario: Marks inside marks
- **WHEN** a line holds bold text with inline code and italic inside
- **THEN** the marks nest, and an asterisk inside the code is text

### Requirement: Links open where they say

`[text](address)` and a bare address with the scheme `https` or `http` SHALL be a link; every other address SHALL stay text. The target and the tooltip SHALL be the address as written. A bare address SHALL end before the punctuation of the sentence.

#### Scenario: An address at the end of a sentence
- **WHEN** the details hold "(see https://example.org/a_(b)). Next"
- **THEN** the link's target is `https://example.org/a_(b)`, and the bracket and the full stop are text behind it

#### Scenario: Another scheme
- **WHEN** the details hold `[x](javascript:alert(1))`, `[x](data:text/html,x)`, `[x](//example.org)` or `ftp://example.org`
- **THEN** each is text as written

#### Scenario: An address that hides where it goes
- **WHEN** an address holds a control character, a direction mark, an invisible character, a backslash, a user name before `@`, a percent sign in its host, an encoded line break or an encoded direction mark
- **THEN** it is text as written

#### Scenario: A text that names another host
- **WHEN** what is seen of a link's text holds anything that reads as a host and is not the one its address opens, whatever marks, invisible characters, other full stops or letters of another width stand in it, a number of four parts and `localhost` included, or names another port of it, or the address has letters outside ASCII in its host
- **THEN** the host the browser goes to stands in brackets behind the link, on both pages

#### Scenario: A text that names no other host
- **WHEN** a link's text is "open the reply", or the host its address opens, with its port or without one
- **THEN** nothing stands behind the link

### Requirement: A link is pressed without leaving the item

A link SHALL open in a new tab with `rel="noopener noreferrer"`, SHALL say so to a screen reader, SHALL be reached by the keyboard and SHALL keep the focus across a live update, which SHALL NOT give it to a link with another address. A click on it SHALL NOT open or close the item. A bare address of more than 60 characters SHALL be shortened on the page, never in the target and never inside its host.

#### Scenario: A press on a link
- **WHEN** the owner presses a link in the details of an opened item
- **THEN** the address opens in a new tab and the item stays open

#### Scenario: An edit while a link has the focus
- **WHEN** a link in an open or a closed item has the keyboard focus, and an edit puts another link before it, or takes it out
- **THEN** the item stays open, and the focus stays on the link with the same address, or on no link when there is none

#### Scenario: A long address
- **WHEN** the details hold an address of 200 characters whose host has 80
- **THEN** the page shows the scheme, the whole host and an ellipsis, and the target and the tooltip hold all 200 characters

### Requirement: Details hold more than paragraphs and lists

The function that reads details SHALL also read lists and code blocks inside an item, tables, code blocks, quotes and headings. A blank line between the two fences of a code block SHALL be a line of the code.

#### Scenario: A list inside an item
- **WHEN** a line that starts with a list marker stands two columns or more deeper than the item above it
- **THEN** it opens a list inside that item, and a line at the outer indent goes on with the outer list, while a marker one column deeper than the item above it goes on with that item's list

#### Scenario: Steps parted by a code block
- **WHEN** the details hold the lines "1. first" and "2. second", a code block, and the line "3. third"
- **THEN** the third step is an item of an ordered list under its number, and not a paragraph

#### Scenario: A table
- **WHEN** the details hold a row with vertical lines, a line of dashes of as many cells, and rows
- **THEN** the block is a table with a header, an alignment per column and the rows, a missing cell is empty, and the text of a cell too many stands in the last cell; the table ends at a line without a vertical line and, when its header starts with one, at a line that does not

#### Scenario: A table of too many cells
- **WHEN** the tables of a text that arrived by sync would hold more than 1000 cells together, empty ones included
- **THEN** a table that goes over that count is a paragraph as written, and a table of 30 rows and 8 columns alone is a table

### Requirement: Reading details loses nothing and takes no long time

No text of the details SHALL be lost, and what forms no block SHALL stand in a paragraph as written. The time to read SHALL grow with the length of the text and no faster.

#### Scenario: Lines that are no table, quote, heading or code block
- **WHEN** the details hold a line with one vertical line and no line of dashes under it, "> 5 MB", "#123" or a fence that no line ends
- **THEN** each is a paragraph as written

#### Scenario: A long text
- **WHEN** a record that arrived by sync holds details of four hundred thousand characters of markers, brackets, backticks, vertical lines or addresses that touch
- **THEN** they are read in time that grows with their length

### Requirement: The elements of the details take their direction from the text

The elements the details are drawn with SHALL be `p`, `ol`, `ul`, `li`, `table` with its head and body, `pre`, `blockquote`, `h4`, `strong`, `em`, `code`, `a`, and `br` between two lines. Every paragraph, list item, heading and cell SHALL take its direction from its text, and each line of a paragraph of several SHALL isolate its own direction.

#### Scenario: Two lines of opposite directions
- **WHEN** a paragraph of the details holds one line written from left to right and one from right to left
- **THEN** each line is shown in its own direction

### Requirement: A table and a code block scroll in a box of their own

A table and a code block of the details SHALL scroll inside a box of their own, which the keyboard reaches and which has a role and a name; a table SHALL have a name from the line right before it, or a fixed one.

#### Scenario: A table under its title, for a screen reader
- **WHEN** the details hold the line "**Costs** per month", a blank line and a table
- **THEN** the table's name is "Costs per month", and its box is a stop of the keyboard named "Scrollable table"

### Requirement: Only details are formatted, and for every item alike

The details of an open, an answered, a closed and a replaced item SHALL be drawn alike; a summary, an answer, a meanwhile text and a work line SHALL stay literal.

#### Scenario: The owner's answer
- **WHEN** the owner's answer holds `**yes**` and an address
- **THEN** the page shows it as written
