# Design

## Context

1. `PULSE_SUMMARY_MAX` (`src/core/pulse/constants.ts`) is read by the write check only (`text-shape.ts`). A record's validator (`records.ts`) asks for a string and has no upper bound, so a lower limit changes no fold. `PULSE_CHANGE_TEXT_MAX` was lowered the same way.
2. `pulseDetailsBlocks` (`details-blocks.ts`) reads paragraphs and flat lists. The page's script holds a mirror of it, and one table of cases holds the two together. The Markdown page draws the same blocks inside a quote.
3. No code of the product raises an item itself: every summary comes from an agent or from a program that calls the tool.

## Decisions

### D1. The limit is 120 code points, for new writes only

1. 120 is what the compact listing and the index of spellings already keep of a summary, so a summary within the limit is whole in both. The candidates of an ambiguous reply (80 code points) and the session block, which has a budget, may still cut it.
2. The refusal is "summary must hold 1 to 120 characters (it holds N): keep only the essence in it and put the rest into details". Quotation marks are not refused, because names stand in them.
3. An edit that names other fields does not check the stored summary. A restating raise and an edit that name a long summary are refused, since they write it.

### D2. A cut ends at a word

1. `cutText` (`format.ts`) goes back to the last white space when that keeps at least half of the room; a longer word, or a text written without spaces, is cut where the room ends. The session block, which looks for the longest text that fits its budget, uses the same rule.
2. The body of the notification of a moved item is its summary cut to 120 code points. The bodies of the other notifications are change texts, which have a limit of their own.
3. The change command's document keeps the whole summary: that every field of the item arrives whole is its contract, and a program that shows a line cuts it by its own room.
4. What a voice says is unchanged: the first sentence of a summary up to 140 code points, else nothing.

### D3. The blocks

One function in one file reads a text into blocks, so no load point gains a file.

1. **Code block.** Three backticks or more, alone or with one word (the language, which is not shown), to a line of at least as many backticks. A fence with no end is written as text. The lines keep their white space, less the indent of the fence.
2. **Heading.** One to six `#`, white space, text. All levels are drawn alike, small.
3. **Quote.** Lines that start with `>`. The first needs white space and a character that is no digit behind it, so "> 5 MB" stays as written. A quote holds the other blocks and no further quote.
4. **Table.** A header row with a vertical line in it, then a line of dashes with an optional colon at each end and the same count of cells, then rows until a line without a vertical line, or, when the header starts with one, a line that does not: a sentence with a vertical line right under a table is no row. `\|` is a vertical line inside a cell. A missing cell is empty; the text of cells too many stays in the last cell, so nothing is lost. A table has at most 30 columns; a wider one is text as written. The tables of one text have at most 1000 cells together, the header and the empty cells added to a short row included, and a table that goes over that is text as written: a text may arrive by sync at any length, and thirty columns over short rows would turn each few characters into thirty elements. A text within the limit of 1500 characters cannot write out that many cells, so details an agent writes meet it only with a wide header over many short rows.
5. **Lists.** The flat lists keep their rules. A list line that stands at least two columns deeper than the item above it opens a list inside that item, a tab counting four columns, to four levels; a deeper line joins the fourth. A code block indented under an item belongs to it. An ordered list of one item is still text as written, at every level, unless its number goes on from, or into, an ordered list of two or more: a code block between two steps is common, and must not turn the step after it into text. Single numbered lines parted by blank lines stay as written, as before.
6. The inline enumeration on one line keeps its guards.
7. Reading is linear: every line is looked at a fixed number of times, the end of a fence is known from one pass from the end, and the nesting is bounded.

### D4. The marks inside a line

`pulseDetailsSpans` reads one line (of a paragraph, an item, a heading, a cell) into text, code, bold, italic and links. A mark never reaches over a line break.

1. Code in backticks and links are found first; bold and italic never cut into them.
2. Bold is `**x**`; italic is `*x*` or `_x_`. A mark opens and closes only at the edge of a word, and italic only before a letter, a digit or an opening mark, so `snake_case`, `*.ts`, `src/**/*.ts`, `2*3*4`, `__init__` and `a * b` stay as written. Bold also opens and closes beside a letter without upper and lower case, since words of such letters may stand without spaces. Two underscores and three asterisks are no mark.
3. A mark with no partner, a mark behind a backslash, the backslash and every other mark are text.

### D5. Links

1. `[text](address)` and a bare address, with the schemes `https` and `http` only. A title behind the address, an address in angle brackets and an image are not read.
2. A bare address ends before white space, a quotation mark, an angle bracket, a backtick and, outside ASCII, a mark that ends a sentence or a part of one, a quotation mark, a bracket, an em dash or an ellipsis; full stops, commas, other sentence marks and a closing bracket that nothing inside the address opened are not part of it.
3. An address is no link, and stays text, when it holds a control, format, private-use or default-ignorable character, a backslash, one of `"<>{}|^` or a backtick, a user name (`@` before the path), a percent sign in the host, a percent sign that encodes nothing, an encoded control character or direction mark, or more than 2000 characters. A link text with a direction mark, or with nothing to see, makes no link.
4. The target is the address as written. The whole address is the link's tooltip, always.
5. The host is written behind the link in brackets when the words may mislead: when what is seen of the text holds anything that reads as a host and is not the one the link opens, and when a browser goes to another host than the letters say (letters outside ASCII, a number in another notation). A phone shows no tooltip, so this case is not left to it.
   1. What is seen is the joined text of the parsed marks, without invisible characters, control characters other than white space and marks over letters, with letters of another width as the plain ones and with every sign outside ASCII that looks like a full stop as one.
   2. A host is a name with a full stop in it, a number of four parts, `localhost`, a name before a port or behind the slashes of a scheme, and a number of the sixth version of the protocol. What follows a host behind one more full stop, or a sign that looks like one, does not hide it ("example.org…2026").
   3. The rule is strong on purpose: a file name ("report.pdf") and a host above the one that opens ("example.org" for `docs.example.org`) get the host as well. Another port of the same host gets it too; an address without a port has the port of its scheme. Only the same host, with or without `www.` and with its port or none, and words that hold none ("open the reply", "v1.2.3") stay alone.
   4. Not told: a letter that is drawn like a full stop, and two parts of a name with a plain space between them.
6. A bare address of more than 60 code points is shortened to the eye. Its host is never cut.
7. The web page opens a link in a new tab with `rel="noopener noreferrer"`. The link stands in the item's body, outside the line that opens it, so a click does not close the item. A live update keeps the keyboard focus on it, told by its address and its place among the links to the same one, and keeps a closed item open as it does an open one.

### D6. The Markdown page

1. The blocks stand in the item's quote as the page's own Markdown. Text between marks is written by the page's literal rule, so what the reader did not read as a mark still forms nothing.
2. A bare address is written as `<address>`, whole. A code block carries no language word: a plugin of the editor may run a block by its language.
3. A known plugin takes the text of every `code` element of the page, a span or a block, trims it, and runs it as a query or a script when it starts with an equals sign, or with a dollar sign and one. So no code on the page starts with them, white space aside, at any depth and in every field:
   1. A code span has these signs written as character references before it, a span the literal rule wrote around a fragment included (`==` of a highlight, `$=` of math), in a summary as in the details.
   2. A code block that starts with them is written as one code span per line, each by rule 1, with an empty line where the block has one. It loses the look of a block and keeps every character.
   3. A code span whose text starts or ends with a backtick, or has a space at both ends, stands between two more spaces. A reader takes a space away only where both sides have one, so a space on one side would be shown.
4. A vertical line in a cell is written as a character reference outside every code span, so no reader splits a cell inside one.
5. In the address of a link, named or bare, a dollar sign, an equals sign behind another one and the square brackets behind the host are percent-encoded, so that the editor reads no math, highlight or embed in it. Most servers read both spellings alike; one that compares the address as sent (a signed link, a route in the fragment) may not, which is accepted here. A backtick, `<` and `>` make no address (D5.3). The web page keeps the address as written.
6. In a line with marks a lone `$` or `~` is written as code when the line holds two of them, so no pair forms across the marks.
7. A character right outside a mark is a character reference where a parser would not take the mark for one beside it: a character of two UTF-16 units, and a letter when the text inside the mark ends in a code span the page wrote. So is a caret before a named link, which would open a footnote.

### D7. The web page

1. The script builds elements from text with `createElement` and `createTextNode`. The one new address it sets is a link's target.
2. New elements: `a`, `h4`, `blockquote`, `pre`, `code`, `strong`, `em`, `table` and its parts. The styles use the page's tokens. A link is the ink colour, underlined; the accent keeps its places.
3. A table and a code block scroll inside a box of their own. The box is a stop of the keyboard (`tabindex="0"`), so that it scrolls without a pointer, has the role `group` and a fixed name ("Scrollable table", "Code"), and keeps the focus across a live update.
4. A table has a name for a screen reader: the last line of the paragraph or the heading right before it, without its marks, and "Table" where there is none or it has more than 120 characters.
5. A link says "(opens in a new tab)" to a screen reader, in a span nobody sees.

### D8. What stays

1. The limit of `details` stays 1500: a table of ten rows with a link in each fits.
2. An answer, a work line, a meanwhile text and a summary stay literal: only the details are formatted, on the web page for an open, an answered, a closed and a replaced item alike. The Markdown page keeps a closed item on one line, without its details.

## Rejected

1. A Markdown library in the page: a second policy of what is safe, and a larger page.
2. Refusing addresses or quotation marks in a summary: names and titles hold both, and the limit already forces the essence.
3. Raising the change command's document with a second, cut summary: a new field for a case that ends with the old items.
