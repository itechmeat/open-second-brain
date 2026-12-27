# pulse-board Specification Delta

## ADDED Requirements

### Requirement: The owner's order of the projects is a shared setting

The order of the projects SHALL be the shared setting `pulse.project_order`, one for the whole board: 1 to 64 distinct ids, each a project id, `outside`, or `old:<key>` for a group 2.2.0 wrote and nobody adopted. It SHALL be operator-only, and every reader SHALL take it only from records with the owner's authority. A release that does not know it SHALL keep it and ignore it.

#### Scenario: A group of a key in another script
- **WHEN** a group 2.2.0 wrote under a key in letters outside the Latin script ("notes" in the user's language) is on the board and the owner orders `old:` followed by that key first
- **THEN** the setting, the fold, the page's route and the command each take the id, its key checked by the board's own group-key rule, and the group comes first

#### Scenario: An agent cannot set it
- **WHEN** an agent sets `pulse.project_order` through `brain_settings`
- **THEN** the write is refused `operator_only_setting` and nothing is written

#### Scenario: A value of the wrong shape
- **WHEN** the owner sets the setting to a list that repeats an id or holds `x:notes`
- **THEN** the write is refused `invalid_setting_value` and nothing is written

#### Scenario: A record of another authority
- **WHEN** a record of the setting with agent authority arrives by sync, as a set, a seed or an unset
- **THEN** every reader ignores it, counts it with the rejected records, and keeps the owner's order

### Requirement: Every reader of the board follows the owner's order

The snapshot, the Markdown page, the web page, `o2b brain pulse` and the tool's read answer SHALL show first the groups the order names, in its order, then every other group in the order of first appearance on the board (unadopted 2.2.0 groups after the projects), then "Outside projects" when the order does not name it. An id that names no group now SHALL be skipped; an id that resolves to another canonical project id SHALL count as that project.

#### Scenario: The order in force
- **WHEN** the board holds projects `alpha` (first appearance), `beta` and `gamma` and "Outside projects", and the order names `gamma`, `outside` and `alpha`
- **THEN** the snapshot, the Markdown page, the board JSON of the web page and `o2b brain pulse` list `gamma`, "Outside projects", `alpha`, then `beta`

#### Scenario: A new project goes to the end
- **WHEN** an order is set and a project the order does not name raises its first item
- **THEN** the new project is listed after every project the order names, and "Outside projects" stays last unless the order names it

#### Scenario: Unknown ids
- **WHEN** the order names an id that no project of the board holds
- **THEN** the id is skipped and the other groups keep their places

#### Scenario: A group 2.2.0 wrote, adopted later
- **WHEN** the order names `old:notes` before `beta`, and a project that has no place in the order later adopts the group `notes`
- **THEN** that project takes the place of `old:notes`; had it a place of its own, `old:notes` would be dropped

#### Scenario: No order
- **WHEN** the setting is not set or has been cleared
- **THEN** the projects come in the order of first appearance and "Outside projects" last

### Requirement: The owner orders the projects from a terminal

`o2b brain pulse order <project>...` SHALL replace the order with the groups named (letters, name, id, `q`, or a 2.2.0 key); `--clear` SHALL remove it. A name of nothing, a board not read whole, or a configuration naming another store SHALL refuse it with exit 1 and nothing written; a group named twice SHALL be a usage error. It SHALL write with human authority and wake the watch service.

#### Scenario: The command sets the order
- **WHEN** the owner runs `o2b brain pulse order gm q al`
- **THEN** the board lists `gamma`, "Outside projects", `alpha`, then the other projects, and the command prints the letters in that order

#### Scenario: A name that is no project
- **WHEN** the owner runs `o2b brain pulse order gm zz`
- **THEN** the command exits 1 naming `zz`, and the order is unchanged

### Requirement: The write gate keeps the order command from agents

The write gate of the pulse board SHALL deny `o2b brain pulse order`, and `o2b brain settings set` or `unset` of `pulse.project_order`, run from a shell to every agent, the main thread included, as it denies `answer` and `rename`, with the reason that they record the owner's own authority.

#### Scenario: The gate
- **WHEN** an agent's shell call runs `o2b brain pulse order gm al`
- **THEN** the call is denied, and the same call written for a Windows shell is denied too

#### Scenario: The settings command
- **WHEN** an agent's shell call runs `o2b brain settings set pulse.project_order '["outside"]'`
- **THEN** the call is denied, while a set of another key passes
