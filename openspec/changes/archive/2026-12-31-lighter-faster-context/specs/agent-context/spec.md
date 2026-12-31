# Spec Delta

## MODIFIED Requirements

### Requirement: Session start digest
At session start an agent SHALL receive, within a configured token budget: the heads of the active topics of its project scope (title, one-line description, status, goal), its applicable rules, and the pinned note of its own project. It SHALL NOT receive topic bodies, raw records or other projects' topics or notes. A declared child session SHALL receive what `delegated-sessions` states instead.

#### Scenario: Agent starts in an unlinked worktree
- **WHEN** an agent starts in a worktree of a repository whose remote names project P, with no pointer
- **THEN** it receives the heads of P's active topics and one line saying to pass a topic's title or id as `topic` to `brain_note` when a note advances it

#### Scenario: Agent starts in a project with many topics
- **WHEN** an agent starts in project P that has 30 active topics and the budget fits 12 heads
- **THEN** it receives at most 12 heads, chosen by relevance to the session, plus a line saying how many more exist and how to list them

#### Scenario: A child session starts
- **WHEN** a session with the role `child` starts in project P, which has active topics and a pinned note
- **THEN** it receives its rules and neither topic heads nor the note
