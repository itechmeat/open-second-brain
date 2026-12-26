# pulse-board Specification Delta

## MODIFIED Requirements

### Requirement: An item has a closed kind and bounded text

An item SHALL have one kind of `question`, `approval`, `action` or `notice`, a summary and optional details within the limits of the next requirement. The summary SHALL hold the essence alone; everything else SHALL go to the details, which MAY hold paragraphs, lists, tables, links, bold, italic, code, quotes and small headings. Apart from the rule on private regions, no details SHALL be refused for their markup: what the pages do not format is shown as written.

#### Scenario: Summary at the limit
- **WHEN** an agent raises an item whose summary has 120 characters
- **THEN** the item is recorded

#### Scenario: Summary too long or with a line break
- **WHEN** an agent raises an item whose summary has 121 characters, or a summary of 50 characters that holds a line break, or edits an item with either
- **THEN** the call is refused with reason `invalid` naming `summary`, no record is written, and the message about the length says in one sentence to keep the essence and to put the rest into `details`

#### Scenario: A name in quotation marks
- **WHEN** an agent raises an item whose summary holds a name in quotation marks and is within the limit
- **THEN** the item is recorded

#### Scenario: Details with a heading, an image or HTML
- **WHEN** an agent raises an item whose details hold a line `## Plan`, or `![x](y.png)`, or `<br>`
- **THEN** the item is recorded with the details as given, and the pages draw the heading and show the image and the tag as text

#### Scenario: Details with a comparison
- **WHEN** an agent raises an item whose details hold `x<y`, `a<b and b<c`, `a<! b`, the two lines `Check if x<y before merging` and `Otherwise a > b fails`, or the two lines `<img` and `src=x>`
- **THEN** the item is recorded with the details as given

#### Scenario: Details with a small table
- **WHEN** an agent raises an item whose details hold a paragraph, a three-item list and a table of 3 rows and 3 columns, 900 characters in all
- **THEN** the item is recorded with the details as given

#### Scenario: Details too long
- **WHEN** details have 1501 characters
- **THEN** the call is refused with reason `invalid` naming `details`

#### Scenario: Unknown kind
- **WHEN** an agent raises an item of kind `todo`
- **THEN** the call is refused with reason `invalid` naming `kind`

### Requirement: Item texts are bounded

Characters SHALL be counted as Unicode code points, and a line break is any character of the board's one rule. An item text outside its limit SHALL be refused with reason `invalid` naming the field: `summary` 1 to 120, no line break; `details` 1 to 1500 (`null` in an edit clears it); `meanwhile` 1 to 200, no line break; `deadline` a calendar date `YYYY-MM-DD`; `key` 1 to 64 lower-case letters, digits and hyphens, starting with a letter or digit.

#### Scenario: A line break of the board's rule
- **WHEN** an agent raises an item whose summary, meanwhile text or work line holds U+2028, U+2029, U+0085, a vertical tab or a form feed
- **THEN** the call is refused with reason `invalid` naming the field; a record from another machine that holds one in such a field is shown with the break collapsed on every surface

#### Scenario: Details too long
- **WHEN** details have 1501 characters
- **THEN** the call is refused with reason `invalid` naming `details`

#### Scenario: A date that does not exist
- **WHEN** an agent raises an item with `deadline` `2026-02-30`
- **THEN** the call is refused with reason `invalid` naming `deadline`

#### Scenario: A summary that mentions code
- **WHEN** an agent raises an item whose summary is `Fix Promise<void> return`, with a meanwhile text `keeping <div> wrappers`
- **THEN** the item is recorded with both texts as given, and the page shows them as literal text

## ADDED Requirements

### Requirement: A change text is bounded

A `change_text` that, after both ends are trimmed, has other than 1 to 140 code points or holds a line break SHALL be refused with reason `invalid` naming the field.

#### Scenario: A change text over its limit
- **WHEN** an agent raises an item whose `change_text` has 141 code points
- **THEN** the call is refused with reason `invalid` naming `change_text`, and nothing is written

### Requirement: One rule says what a line break is

A line break SHALL be `\n`, `\r`, U+2028, U+2029, U+0085, a vertical tab or a form feed, for every one-line field: such a field SHALL be refused when it holds one at a write, and a record that holds one SHALL be shown with the break collapsed.

#### Scenario: The page reads the same characters
- **WHEN** the pulse page draws a one-line field and a details text that each hold one of these characters
- **THEN** the field stands on one line with a space in the place of the break, and the details stand on two lines

### Requirement: The limit of a summary binds new writes only

A record that holds a summary longer than the limit SHALL fold, be shown, be answered, closed, withdrawn, reopened and moved, and be edited in its other fields, whether this release or an earlier one wrote it on this machine or on another.

#### Scenario: A long summary written by an earlier release
- **WHEN** the store holds an item whose summary has 400 characters, and the item is edited in its details, answered and closed
- **THEN** every write is recorded and the item keeps its summary whole

#### Scenario: A long summary that arrives by sync
- **WHEN** another device's shard with a raise of 400 characters arrives
- **THEN** the item stands on the board with its whole summary, and no line is reported as invalid

### Requirement: Agents are told how to write an item

The description of `summary` in the schema of `brain_pulse` SHALL say that it is one line of at most 120, holds the essence alone with the result first, and takes no quotation, address or list of names, which go to `details`. The description of `details` SHALL name what is formatted. The skill text and the documents SHALL say the same, the server instructions in short: one short line, the rest in details. Each description SHALL stay within the cap of a property description.

#### Scenario: The schema
- **WHEN** the schema of `brain_pulse` is read
- **THEN** both descriptions hold these rules, and `auditToolDescriptions` reports nothing for the pulse tools
