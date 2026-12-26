# Spec Delta: call-guidance

## Purpose

What a refused tool call says about the call that would have been accepted, and what it never repeats.

## ADDED Requirements

### Requirement: A refusal shows a call to send

When a call is refused for an unknown argument, or for a missing required argument, a value of the wrong type or a value outside its list that the refusal names, the message SHALL hold a call of the same tool that names only declared arguments, holds every required one, keeps the known arguments of the caller and uses the suggested name of a mistyped one. The call SHALL pass the tool's schema once its placeholders are filled.

#### Scenario: A mistyped name

- **WHEN** a client calls `brain_note` with `txt`
- **THEN** the call is refused, `txt` is named, and the message holds `brain_note {"text":"<string>"}`

#### Scenario: A name close to nothing

- **WHEN** a client calls `brain_note` with `message`
- **THEN** the call is refused and the message holds the same call

#### Scenario: A value outside its list

- **WHEN** a client calls `brain_feedback` with `signal` set to `good`
- **THEN** the message holds a call with `topic`, `signal` as `positive|negative` and `principle`

#### Scenario: A refusal that names no argument of the schema at fault

- **WHEN** a handler refuses a call for a need the schema does not declare
- **THEN** the message is the handler's own, with nothing added

### Requirement: Names when no call can be shown

When the call would be empty, the message SHALL list the names of the arguments the tool declares.

#### Scenario: A tool without required arguments

- **WHEN** a client calls `brain_query` with `pref`
- **THEN** the message lists `preference`, `ids`, `topic` and `since` among the names

### Requirement: A refusal repeats no value

The added text SHALL hold no value the caller sent.

#### Scenario: A secret in the call

- **WHEN** a refused call holds a key as the value of any argument
- **THEN** the key is not in the added text

### Requirement: Guidance accepts and refuses nothing

An unknown argument SHALL stay refused, and a call that was accepted before SHALL be answered as before.

#### Scenario: One unknown among known

- **WHEN** a call holds all required arguments and one unknown one
- **THEN** it is refused and nothing is written

#### Scenario: A refusal for another reason

- **WHEN** a call is refused because a feature is off, a vault is frozen or a token may only read
- **THEN** the message is the one of before
