# pulse-trigger Specification Delta

## ADDED Requirements

### Requirement: A notice is never reported stale

The change command's document SHALL carry no change with `op` `stale` for a notice, however long the agent that raised it is silent, and the `stale` count of its `counts` SHALL count no notice. Every other change of a notice SHALL be reported as before, with its `kind`: its raise, an edit, the owner's answer, and the close the owner's mark writes, whose `text` is the fixed sentence of that mark.

#### Scenario: A silent agent
- **WHEN** an agent raised a notice and a blocked question three days ago at 09:00, wrote no board record in the project since, and a board entry point runs after 09:00 today on a machine with a command
- **THEN** the command receives one change with `op` `stale` for the question and none for the notice, and the document's `counts.stale` is 1

#### Scenario: A notice raised
- **WHEN** an agent raises a notice with the change text `The import fix is merged`
- **THEN** the command receives one change with `op` `raised`, `kind` `notice` and that text

#### Scenario: A notice marked seen
- **WHEN** the owner marks that notice seen on the page, with board language `en`
- **THEN** the command receives one change with `op` `closed` and the text `Marked as seen by the owner on the page.`

#### Scenario: A snapshot an earlier release built
- **WHEN** the previous snapshot was built by 2.3.1 and marks a notice stale, and the next rebuild marks it not stale
- **THEN** the command receives no change for that difference

### Requirement: A moved item is reported with operation moved

When an item is moved to another project with `o2b brain pulse move`, the change command's document SHALL report one change with `op` set to `moved`, `project` set to the target project, `token` set to the item's new token, and `previous_token` set to the token it held before the move.

#### Scenario: Item moved to another project
- **WHEN** item `al1` of project `alpha` is moved to project `beta` as `be1`
- **THEN** the trigger document carries one change with `op` `moved`, `project` `beta`, `token` `be1`, and `previous_token` `al1`
