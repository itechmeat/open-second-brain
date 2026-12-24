# host-config-text Specification

## Purpose

State how an install and an uninstall treat a host configuration that a parser other than the host's cannot read.

## Requirements

### Requirement: A configuration the host accepts is not refused

An install into Grok Build or Aider SHALL NOT refuse a configuration because a parser other than the host's cannot read it. It SHALL keep the existing text and add its own part after it. An uninstall SHALL remove that part whether or not the file parses.

#### Scenario: Only the host reads the file
- **WHEN** Open Second Brain is installed into Grok Build whose configuration holds the integer `9223372036854775807`
- **THEN** the install succeeds and the existing text is unchanged but for white space at its end

#### Scenario: The file does not parse
- **WHEN** Open Second Brain is uninstalled from a configuration that did not parse before the install
- **THEN** the file holds the text it held before the install, except that blank lines at its end are dropped and it ends with one line break
