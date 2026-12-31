# server-text-budget Specification

## Purpose

Bounds what the servers put into every context of an agent, their instructions and their tool lists, so that each duty arrives before the place where a host cuts the text.

## Requirements

### Requirement: Both servers carry the core and the guards of the pulse rule

With `--harness claude-code`, the text of the full, the writer and the catalog scope SHALL each hold the core and the guards of the pulse rule, all three forms of a reply included. No other sentence of 40 characters or more, the identity line apart, SHALL stand in the text of the writer scope and in that of the full or the catalog scope. A server SHALL not need to know whether the other one runs.

#### Scenario: Both servers of the plugin
- **WHEN** the texts of the two servers are rendered from the arguments in the plugin manifest
- **THEN** they share the identity line, the core and the guards, and no other sentence

#### Scenario: The writer server did not start
- **WHEN** an agent sees the text of the full server alone
- **THEN** it holds the reply rule with its forms, the ask rule, the notice rule and every guard

### Requirement: The full text asks for the rules of a session without a digest

With `--harness claude-code`, the text of the full scope SHALL ask, in words of its own and before the core, to call `brain_context` first in a session that no digest opened, wherever that tool is callable.

#### Scenario: No start text and no writer server
- **WHEN** an agent sees the text of the full server alone
- **THEN** its first sentence after the identity asks for the call of `brain_context`

#### Scenario: The tool is withheld
- **WHEN** the runtime withholds `brain_context`
- **THEN** the text does not ask for the call

### Requirement: Nothing stands past the cut of Claude Code

With `--harness claude-code`, the text of each scope SHALL be at most 4096 characters long for a server that offers every tool, an agent name of 64 characters, a vault purpose at its limit and a pending digest. A sentence that does not fit SHALL be moved to a place the agent reads when it needs it, never cut.

#### Scenario: The longest case
- **WHEN** the three texts are rendered for it
- **THEN** each ends at or before character 4096

#### Scenario: A word too many
- **WHEN** a sentence is added so that the longest case of one scope passes the cut
- **THEN** a test fails and names the scope and the length

#### Scenario: Another host
- **WHEN** the same scopes are rendered without that harness
- **THEN** the texts are byte for byte those of 2.7.1, apart from the sentence on child sessions and subagents

### Requirement: What a field's description says is not repeated

The writer's text for Claude Code SHALL leave the rules for `spoken_text` and `owner_language` to the descriptions of those fields, and SHALL keep the rules for `change_text`. A test SHALL name each rule that left the text and the description that states it. The cap on a property description SHALL stay as it is.

#### Scenario: A rule in the schema
- **WHEN** the writer's text for Claude Code is read together with its tool list
- **THEN** every rule on the text of a change is stated

### Requirement: The working profile lists what the texts name

The tool profile `working` SHALL list the writer set and every tool that a skill, an injected text, a server instruction or a refusal names to an agent, with `brain_artifact_get` and `tool_hydrate`. What the plugin of a host calls by itself SHALL work under it and stand in no list. A test SHALL read those texts and fail when one names a tool the profile withholds. The profile SHALL be chosen by name and SHALL not be the default.

#### Scenario: A skill names a new tool
- **WHEN** a skill starts to name a tool that is not in the profile
- **THEN** the test fails and names the skill and the tool

#### Scenario: No profile is named
- **WHEN** a server starts without a profile
- **THEN** it lists every tool, as before

#### Scenario: A tool outside the profile
- **WHEN** an agent under `working` needs a withheld tool
- **THEN** the withheld block names the shell call `o2b tool-call` and the setting that lists every tool, and `tool_hydrate` marks the tool as withheld and names the same way

#### Scenario: A limit of the launch
- **WHEN** a server starts with `--read-only`, or with a flag that switches tools off or limits their number
- **THEN** no text, report or answer of `tool_hydrate` names a way to a withheld tool

### Requirement: The guidance never promises a call the host refuses

A text for Claude Code SHALL not say that a tool missing from the list stays callable. The documentation of the `catalog` profile SHALL say that Claude Code cannot call a hidden tool.

#### Scenario: The catalog text on Claude Code
- **WHEN** the catalog scope is rendered with the harness `claude-code`
- **THEN** its text sends the agent to `o2b tool-call` for a tool that is not listed, unless the launch withholds tools
