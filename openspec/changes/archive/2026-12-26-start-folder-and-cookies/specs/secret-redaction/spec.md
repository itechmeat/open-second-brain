# Spec Delta: secret-redaction

## Purpose

Which login cookies and vendor tokens the redactor of Open Second Brain hides in text and in structured data, and which text that only looks like them it leaves readable.

## ADDED Requirements

### Requirement: A login cookie is hidden

Text and structured data that pass the redactor SHALL lose the value of a login cookie and keep what stands around it. A cookie SHALL be known by its place: a `Cookie` or `Set-Cookie` header in raw text, in JSON or in an HTTP archive, an entry of an archive's `cookies` list, and the value of the cookie flag of curl. A second pass over the result SHALL change nothing.

#### Scenario: A command line

- **WHEN** a text holds a curl or wget command with a cookie, in a header argument or behind the cookie flag of curl, quoted or not
- **THEN** the cookie is hidden, and the rest of the command, its address included, stays

#### Scenario: A header

- **WHEN** a text holds a `Cookie:` or `Set-Cookie:` header, as a line, as a member or an array of a JSON object, or inside a JSON string
- **THEN** its whole value is hidden, and the lines and members beside it stay

#### Scenario: Saved browser traffic

- **WHEN** an HTTP archive holds cookies in its headers and in its `cookies` lists
- **THEN** every value is hidden, the names stay, and the result is still valid JSON

#### Scenario: Structured data

- **WHEN** a tool result holds a cookie in an argument list, a header object or a list of name and value pairs
- **THEN** the value is hidden there as it is in text

### Requirement: What is no cookie stays readable

The word cookie alone SHALL NOT hide anything. A value without a `name=` in it SHALL stay outside a `cookies` list, so the name of a cookie file does, and the short flag `-b` SHALL be read as a cookie only behind curl in the same command.

#### Scenario: A cookie file

- **WHEN** a curl command names a cookie file to read or to write
- **THEN** the command stays as it is

#### Scenario: Another program

- **WHEN** a command other than curl takes a `-b` flag with a value of the form `name=value`
- **THEN** the command stays as it is

#### Scenario: Prose, style sheets and code

- **WHEN** a recipe, a selector, a comparison or a description of the header holds the word cookie
- **THEN** the text stays as it is

### Requirement: Tokens of more vendors are hidden

Where bare tokens are hidden, a token of Doppler, Supabase, Cloudflare, GitLab or a Telegram bot SHALL be hidden whole. A key a vendor publishes as public, and text that only begins like a token, SHALL stay.

#### Scenario: A token in a sentence

- **WHEN** a text with one of these tokens is redacted with token redaction on
- **THEN** the token is hidden, and the words around it stay

#### Scenario: A token in an address

- **WHEN** the address of a call holds the token of a Telegram bot
- **THEN** the token is hidden whole, and the rest of the address stays

#### Scenario: Text that only looks like a token

- **WHEN** a text holds a publishable key of Supabase, or a line number before a long file name
- **THEN** the text stays as it is

### Requirement: Long input does not slow the redactor out of proportion

The time to read cookies and vendor tokens SHALL grow in proportion to the length of the text, also for text built against the rules.

#### Scenario: Four times the text

- **WHEN** a text of repeated headers, quotes, lists, flags or token parts that never end is made four times as long
- **THEN** the time grows about as much as the length, and not with its square
