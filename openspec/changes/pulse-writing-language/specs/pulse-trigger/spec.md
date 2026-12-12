# pulse-trigger Specification Delta

## ADDED Requirements

### Requirement: Every change names the language its writer stated

Every item, line and project change SHALL carry `language`: the tag the writing agent stated with the write that made it, `null` when none was stated or no agent wrote the change. The document's top-level `language` SHALL stay a string: the tag of its newest change that carries one, else `en`.

#### Scenario: Two agents and the owner
- **WHEN** one agent raises an item stating the tag of the user's language, another writes work lines stating `en-GB` after it, and the owner closes the item
- **THEN** the raise carries the tag of the user's language, the line change `en-GB`, the close `null`, and the document of the first two names `en-GB`

### Requirement: No fixed sentence is spoken

`spoken` SHALL never hold a fixed sentence. A change the owner or the product made SHALL carry its English fixed sentence in `text`, its `sentence_key` and `sentence_values`, and `spoken` `null`; a change with a fixed sentence an agent made SHALL speak only `spoken_summary`; every project change SHALL be silent.

#### Scenario: An agent's silence
- **WHEN** an agent's open items in a project turn stale
- **THEN** the `agent_stale` project change carries `sentence_key` `project.agent_stale`, `spoken` `null` and `language` `null`
