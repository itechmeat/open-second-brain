# Spec Delta: provider-answers

## Purpose

How the answer of a language model or an embedding provider is judged before it is used, so that an empty reply never counts as a result.

## ADDED Requirements

### Requirement: An empty reply is not an answer

Where a successful reply of an external service must have content, an empty body SHALL be reported as an error of that service. It SHALL NOT be read as an empty result, and it SHALL NOT be stored in a response cache. This holds for the research providers and page reads, for the embedding providers, and for the update poll of the message capture. It SHALL hold on every supported version of the runtime, also when a compressed body was cut off and arrives as an empty text without an error.

#### Scenario: A research provider answers with nothing

- **WHEN** a research provider answers with status 200 and an empty body
- **THEN** the request fails with an error of kind `payload`, and the cache holds no entry for it

#### Scenario: A compressed body is cut off after its header

- **WHEN** a reply is marked as compressed and ends before its first byte of content
- **THEN** the request fails with a typed error and is not cached

#### Scenario: An embedding provider answers with nothing

- **WHEN** an embedding provider answers with status 200 and an empty body
- **THEN** the call fails with `EMBEDDING_PROVIDER_HTTP`, and the message says how many vectors were expected

#### Scenario: An update poll answers with nothing

- **WHEN** the update poll of the message capture gets an empty body
- **THEN** the poll fails, and it does not count as a poll without new messages
