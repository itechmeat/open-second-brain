# pulse-trigger Specification Delta

## ADDED Requirements

### Requirement: A fixed sentence carries its key and its values

Every item change and every project change SHALL carry `sentence_key`, the stable key of the fixed sentence of its `text`, `null` exactly when `text` is its writer's own words, and `sentence_values`, the values that sentence takes as strings in the form the English sentence prints them, `null` exactly when the key is. For a change this release makes, the English template of the key with each value put in SHALL equal `text`.

#### Scenario: The owner's close from a terminal
- **WHEN** the owner closes an item from a terminal
- **THEN** its change carries `sentence_key` `item.closed_by_owner_terminal`, `sentence_values` `{}`, `text` the English template of that key, `spoken_summary` the first sentence of the item's summary, and `spoken` `null` (change pulse-writing-language: no fixed sentence is spoken)

#### Scenario: An agent's own words
- **WHEN** an agent closes an item with its own change text and spoken text
- **THEN** its change carries `sentence_key` `null`, `sentence_values` `null` and `spoken_summary` `null`

#### Scenario: A new pair of letters for a project
- **WHEN** the owner gives a project the letters `sx` in place of `so`
- **THEN** the project change carries `sentence_key` `project.letters_changed` and `sentence_values` `{ "previous_letters": "so", "letters": "sx" }`

### Requirement: A spoken fixed sentence names its summary

Every item change SHALL carry `spoken_summary`. With a key, `spoken_summary` SHALL be the first sentence of the item's summary as the product cuts it for the ear, and `spoken` SHALL never hold the fixed sentence (change pulse-writing-language); with none, `spoken` is `spoken_text`, else `text`, and `spoken_summary` `null`.

#### Scenario: A summary of two sentences
- **WHEN** the owner closes from a terminal an item whose summary is "Which database? Both were measured."
- **THEN** `spoken_summary` is "Which database?" and `spoken` is `null"

### Requirement: One table holds every fixed sentence

One table in the code SHALL hold every fixed sentence with its key, its value names and its English template, and the English sentence SHALL be rendered from it. The contract SHALL list every key with its values and template, and a new key SHALL be added to that list in the same change that adds it.

#### Scenario: A sentence added without its key
- **WHEN** a fixed change sentence is added to the board's words without a key in the table, or a key without its line in the contract
- **THEN** the tests of the table and of the contract fail

### Requirement: A queue an earlier release wrote is delivered with its keys

A change of a queue an earlier release wrote, which carries no `sentence_key`, SHALL be delivered with the key and the values filled in and its `text` as written.

#### Scenario: A queue an earlier release wrote
- **WHEN** a queue an earlier release wrote holds an owner's close whose fixed sentence that release stored in another language, and whose record the snapshot no longer holds
- **THEN** the change is delivered with its `text` as written, `sentence_key` `item.closed_by_earlier_version`, `spoken_summary` what that release's `spoken` carried after `text`, and `spoken` by the rule of change pulse-writing-language
