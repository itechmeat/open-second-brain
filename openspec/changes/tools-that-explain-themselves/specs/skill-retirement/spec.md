# Spec Delta: skill-retirement

## Purpose

How the author of a skill takes it out of the offers while everybody who names it still reads it.

## ADDED Requirements

### Requirement: A retired skill is not offered

A skill whose front matter holds `deprecated: true` or `deprecated` with a reason SHALL not be offered by `skills_attach`, with or without the decision model, and SHALL not change the score of another skill.

#### Scenario: The old and the new skill

- **WHEN** the text of a turn fits a retired skill and its replacement
- **THEN** only the replacement is offered

#### Scenario: Not retired

- **WHEN** the field is `false`, empty or absent
- **THEN** the skill is offered as before

#### Scenario: A retired local copy

- **WHEN** a retired local skill has the name of a shipped one
- **THEN** neither is offered

### Requirement: A retired skill stays readable and is marked

`list_skills` and `get_skill` SHALL return a retired skill with `deprecated` holding `true` or the reason. Other skills SHALL not carry the field.

#### Scenario: Reading a retired skill

- **WHEN** a client calls `get_skill` for it
- **THEN** the full content comes back with the mark
