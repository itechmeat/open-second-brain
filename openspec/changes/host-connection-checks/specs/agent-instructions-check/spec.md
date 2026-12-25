# Spec Delta: agent-instructions-check

## Purpose

What keeps the instructions and skills of Open Second Brain from Claude Code, and how it is named.

## ADDED Requirements

### Requirement: Every file that hides AGENTS.md from Claude Code is found

When `AGENTS.md` in the vault carries the managed block, the readiness report SHALL fail for each `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in the vault or a folder above it, the root of the file system excepted, that makes Claude Code skip `AGENTS.md`, unless one of the files it reads carries the block or imports a file that does. The report SHALL name paths and SHALL NOT print the text of a file.

#### Scenario: A file in one of the three places

- **WHEN** `.claude/CLAUDE.md`, `CLAUDE.local.md` or a `CLAUDE.md` in a parent folder has no block and no import
- **THEN** the report fails and names that file

#### Scenario: The file imports AGENTS.md

- **WHEN** that file holds an import whose path leads to the vault's `AGENTS.md`
- **THEN** the report does not fail for it

#### Scenario: A marker without its pair

- **WHEN** `CLAUDE.local.md` holds one marker of the block and `CLAUDE.md` holds no block
- **THEN** the report fails and names both files

#### Scenario: A file that is not read

- **WHEN** one of these files, or an import, is a link or cannot be read, and no other carries the block
- **THEN** the result is unknown instead of failed

#### Scenario: The contract stands in GEMINI.md alone

- **WHEN** `AGENTS.md` carries no managed block, `GEMINI.md` does, and `CLAUDE.md` of the vault holds neither the block nor an import of it
- **THEN** the report names `CLAUDE.md` for Claude Code

#### Scenario: The printed line is followed

- **GIVEN** a vault whose path holds a space and a letter beyond ASCII
- **WHEN** the user adds the line the report printed to the file
- **THEN** the report no longer fails for it

#### Scenario: A linked file

- **WHEN** `CLAUDE.md` is a symbolic link
- **THEN** a row says that the file tools of Claude Code refuse to write through it, and the link and its target keep their bytes

#### Scenario: An excluded file

- **WHEN** a pattern of the setting `claudeMdExcludes` covers the file
- **THEN** its row says that the effect is not known, and the result of the report does not change

### Requirement: Files outside the vault count only for Claude Code

The folders above the vault SHALL be looked at only where Claude Code is present. The user's own `~/.claude/CLAUDE.md` SHALL NOT count.

#### Scenario: Another host only

- **WHEN** Claude Code is not present and a folder above the vault holds an unrelated `CLAUDE.md`
- **THEN** the report names no file outside the vault

### Requirement: The setting of Claude Code decides

The report SHALL read the setting "Project instructions" from the user's settings of Claude Code. When it makes Claude Code read both files, the report SHALL NOT fail for a hiding file. When it keeps Claude Code from reading `AGENTS.md`, or the built-in plugin that reads it is switched off there, and nothing Claude Code reads carries the block, the report SHALL fail and name the setting or the plugin.

#### Scenario: The user chose to read both

- **WHEN** the setting is `claude-md-and-agents-md` and a `CLAUDE.md` without the block exists
- **THEN** the report does not fail

#### Scenario: The user turned AGENTS.md off

- **WHEN** the setting is `claude-md` and no `CLAUDE.md` exists
- **THEN** the report fails and names the setting

#### Scenario: The plugin that reads AGENTS.md is switched off

- **WHEN** `enabledPlugins` of the user's settings turns that plugin off and no `CLAUDE.md` carries the block
- **THEN** the report fails and names the plugin

### Requirement: A Claude Code that cannot read AGENTS.md is named

When the block is carried by `AGENTS.md` alone, the report SHALL fail for an installed Claude Code below 2.1.277 and name that version. A version that an installed Claude Code does not tell SHALL be reported as unknown.

#### Scenario: An old Claude Code

- **WHEN** `claude --version` answers 2.1.276
- **THEN** the report fails and names 2.1.277 as the minimum

#### Scenario: The first version that reads it

- **WHEN** `claude --version` answers 2.1.277
- **THEN** the report does not fail for the version

### Requirement: Hidden skills are named

The readiness report SHALL name each shipped skill that Claude Code does not offer because the plugin is disabled or its installed copy lacks the skill. For a host that cannot be asked, the row SHALL say "unknown" with the reason, and SHALL NOT change the result of the report.

#### Scenario: The plugin is disabled

- **WHEN** Claude Code lists the plugin as disabled
- **THEN** the row names every shipped skill and how to enable the plugin

#### Scenario: One skill is missing

- **WHEN** the installed copy lacks one skill folder
- **THEN** the row names that skill only

#### Scenario: Another answer

- **WHEN** Claude Code is installed and its list cannot be read
- **THEN** the row says unknown, never a pass
