# Spec Delta

## MODIFIED Requirements

### Requirement: What the check may send to the model is bounded

The check SHALL send the model at most the last 600 characters of the closing prose and the first 400 characters of the owner's last message. On Claude Code it SHALL send nothing of that message when the host started the turn, and on Codex nothing of it when a goal started the turn; a host whose transcript does not mark such a turn is not told apart. Before any cut, private regions, code, quoted lines and what the redactor hides SHALL be removed from the whole text.

#### Scenario: A private region in the answer
- **WHEN** the final message holds a `<private>` region and ends with a line that asks for approval with no question mark
- **THEN** the request holds nothing of the region

#### Scenario: A turn the host started
- **WHEN** on Claude Code the turn was started by the notice of a background task
- **THEN** the request holds the closing prose and no message of the owner

#### Scenario: A turn a Codex goal started
- **WHEN** Codex started the turn itself for an active goal, with its hidden goal context as the last message in the role of the user
- **THEN** the request holds the closing prose and no message of the owner

#### Scenario: A person writes about the goal context
- **WHEN** a message on Codex names the wrapper of that context but holds more than the wrapped text
- **THEN** it counts as the owner's message
