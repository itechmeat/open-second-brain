# project-rule-delivery Specification

## Purpose

Says which of the owner's rules reach which receiver, so that an agent reads the rules of its project and its work, and knows which were left out and how to read them.

## Requirements

### Requirement: Rules are chosen by the session's project

An injected rule text and `brain_context` SHALL hold the rules about the owner, the environment and the session's project, and every rule without a subject. A rule about another known project SHALL be left out. In a session outside any project, rules about known projects SHALL be left out.

#### Scenario: Two projects
- **WHEN** a session starts in project `alpha` and rules exist about `alpha`, about `beta`, about the owner and without a subject
- **THEN** its text holds all but the one about `beta`

#### Scenario: A rule filed under the display name
- **WHEN** project `alpha` has the display name `Shop` and a rule is about `Shop`
- **THEN** sessions of `alpha` get the rule

### Requirement: A project is known by independent records only

The projects a rule is compared with SHALL come from the board's project records, the display names set on the board, the groups of an older version the owner joined to a project there and the project scopes of topics, with the key and every name of one project as one group. The label of a rule SHALL never make a project known.

#### Scenario: An invented label
- **WHEN** a rule is about `ghost` and no project record or topic names `ghost`
- **THEN** every session gets the rule

#### Scenario: A group of an older version
- **WHEN** a topic and a rule are about `my-folder`, and the owner joined the group `my-folder` to project `shop` on the board
- **THEN** sessions of `shop` get the rule and sessions of other projects do not

#### Scenario: A name the owner set on the board
- **WHEN** the owner gave project `beta` the name `Till` on the board and a rule is about `Till`
- **THEN** sessions of `beta` get the rule and sessions of `alpha` do not

### Requirement: A doubtful rule is delivered

A confirmed rule SHALL be left out only when its label fits exactly one group of names, that group is another project, and every record the choice rests on was read. A rule without a subject, with an unknown name, with a name that fits several projects or with a quarantined subject SHALL be delivered, and so SHALL every rule when a shard is unreadable or a body is missing.

#### Scenario: A name of two projects
- **WHEN** two projects share the name a rule is about, one by its record and one by the name set on the board
- **THEN** every session gets the rule

#### Scenario: An incomplete read
- **WHEN** one shard with project records cannot be read
- **THEN** the text holds the rules of every project, within its budget

### Requirement: The choice comes before the budget

Rules SHALL be chosen before they are fitted into the budget of a text.

#### Scenario: A relevant rule below forty others
- **WHEN** forty rules about `beta` stand above one about `alpha` and the budget holds ten rules
- **THEN** a session of `alpha` gets that rule

### Requirement: The brief about a counterparty shows the rules of its project

The brief that `counterparty_brief_enabled` turns on SHALL take rules by the same choice as the start text, for the project of the folder the prompt was sent from. A rule left out SHALL take no place among those the brief may read or show.

#### Scenario: A rule about another project names the counterparty
- **WHEN** a prompt in project `alpha` names a counterparty that a rule about `beta` and a rule about `alpha` mention
- **THEN** the brief holds the rule about `alpha` alone

### Requirement: A rule is left out whole

A rule that is left out SHALL go with all of its text: every paragraph, heading and list in it. The text of a rule that is delivered SHALL be complete.

#### Scenario: A rule of several paragraphs
- **WHEN** a rule about another project has two paragraphs and stands before a rule of this one
- **THEN** neither paragraph is delivered, and the rule after it is delivered whole

#### Scenario: A rule whose text looks like the digest
- **WHEN** the text of a rule about another project holds a heading and an entry as the digest writes them
- **THEN** nothing of it is delivered, and the count of the rules left out names it once

#### Scenario: A digest compiled before the update
- **WHEN** the text of such a digest does not say for certain where a rule in it ends
- **THEN** every rule of it is delivered whole, and none is counted as left out

### Requirement: A fallback copy serves only its own receiver

A stored copy of a start text SHALL be replayed only for the project, the receiver, the reach and the version of the choice it was made for. A copy without these marks SHALL never be replayed.

#### Scenario: The assembly fails in another project
- **WHEN** a session of `alpha` stored its copy and the assembly of a session of `beta` fails
- **THEN** the second session gets nothing of the first one's text

### Requirement: A waiting part of a start text goes to its own project

Where the rest of a long start text waits for later events, a part SHALL be handed out only at an event from a folder of the project, and the origin, the text was made for; elsewhere it SHALL stay waiting. A text made outside every project MAY go to any folder. A declared child session SHALL get no part. What an earlier version left waiting SHALL be dropped and not delivered, and one line SHALL say so and name the call that returns the rules.

#### Scenario: The session goes to another project and comes back
- **WHEN** a session that started in one project has parts waiting and works in the folder of another, then in the first again
- **THEN** no part is handed out in the other folder, and the next one follows in the first

#### Scenario: A repository of the same name
- **WHEN** the event comes from a repository with the same name and another address
- **THEN** no part is handed out

#### Scenario: The project of the folder changes while the text is made
- **WHEN** a start text is made and its folder is of another project, or of none, before its parts are kept
- **THEN** no part is kept, and the text goes out in one piece

#### Scenario: Parts that wait since before the update
- **WHEN** an event comes from a session whose parts an earlier version stored
- **THEN** none of them is delivered, and one line names the call that returns the rules

#### Scenario: A rule in a part that was dropped
- **WHEN** a rule stood only in a part that was dropped, and a later prompt or answer is about it
- **THEN** the recall may show it, and no quote counts as verified by the part that never arrived

### Requirement: A receiver gets the rules of its role

A subagent and a declared child session SHALL get the chosen rules without those about the owner's identity, tone and personal projects. A rule about the owner's way of working SHALL be delivered to them.

#### Scenario: A subagent
- **WHEN** a subagent starts and the owner has one rule on tone and one on the way of working
- **THEN** its text holds the second and not the first

### Requirement: What was left out is named

A text that leaves out rules SHALL end with one line that says how many, for which reason (another project, the receiver's role, the budget), and how to read them. It SHALL keep the counts of lessons and of the pinned note that were cut. The line SHALL name no other project. When rules about another project were left out, it SHALL ask to read them before work in the folder of that project. When nothing was left out, there SHALL be no line.

#### Scenario: Three reasons
- **WHEN** rules were left out for all three reasons
- **THEN** one line gives the three counts, names `brain_context` and gives the shell command that prints every rule

#### Scenario: Work for another project
- **WHEN** a session in `alpha` is asked for a script in the folder of `beta`, and a rule about `beta` was left out
- **THEN** its start text has told it to read the rules of `beta` first

#### Scenario: Nothing left out
- **WHEN** everything was delivered
- **THEN** the text holds no such line

### Requirement: brain_context answers for the project and gives all on request

`brain_context` SHALL answer for the project of its caller by default and SHALL take an optional `scope` of `project` or `all`. With `all` it SHALL return the rules of every project, as in 2.7.1. The answer SHALL say which scope it holds and how to get the other. When it leaves out rules about another project, it SHALL ask to read them before work in the folder of that project, in the words of the start text. The text of the pinned note SHALL stand once, in `content`.

#### Scenario: The default
- **WHEN** an agent calls `brain_context` with no argument in project `alpha`
- **THEN** the answer holds the rules chosen for `alpha`, the count of the rest and the argument that returns them

#### Scenario: Work for another project, on a host without a start text
- **WHEN** a session in `alpha` calls it with no argument and a rule about `beta` was left out
- **THEN** `content` asks to read the rules of another project before work in its folder, and does not when only rules of the role were left out

#### Scenario: Everything
- **WHEN** it is called with `scope` `all`
- **THEN** the rules are those the answer of 2.7.1 held

#### Scenario: A host that reads one field
- **WHEN** the Hermes provider builds its prompt from `content` alone in a project with a pinned note
- **THEN** the prompt holds the note

### Requirement: The shared digest file stays whole

The digest file every project of a brain shares SHALL keep the rules of all projects. The choice SHALL be made when a text is read for a receiver, and never written.

#### Scenario: A session starts
- **WHEN** a session of project `alpha` starts
- **THEN** the digest file is byte for byte as before
