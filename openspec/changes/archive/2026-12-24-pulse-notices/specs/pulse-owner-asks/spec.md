# pulse-owner-asks Specification Delta

## MODIFIED Requirements

### Requirement: The pulse rule tells agents to raise what they need from the owner

The core of the pulse rule in the server instructions, which stands before a host's cut at 2048 characters (`pulse-board`, "The core of the pulse rule arrives before a cut at 2048 characters"), SHALL say that every question, approval or action an agent needs from the owner is raised as an item with `brain_pulse` before the turn ends, and that the chat names such an item by its token on the line that asks it.

#### Scenario: The instructions of a server with the pulse tool
- **WHEN** a host reads the instructions of a server that offers `brain_pulse`
- **THEN** the core of the pulse rule holds the rule to raise each question, approval or action for the owner before the turn ends and to name its token where it is asked

#### Scenario: A host that cuts the instructions at 2048 characters
- **WHEN** the first 2048 characters of the instructions of the full scope, and of the writer scope, are read alone
- **THEN** each holds that rule whole

### Requirement: Each question line of the final message carries a token

The end-of-turn check SHALL read only the final assistant message the Stop payload carries. A question line SHALL be a line outside fenced code (a fence recognised after any indentation and list markers) and quoted lines whose last character, after inline code spans are removed and closing marks (`*`, `_`, quotes, `)`, `]`) are stripped, is `?` or `？`. A question line SHALL count as covered only when it names, as a whole word, the token of an open or answered item of the board whose kind is `question`, `approval` or `action`. The token of a notice SHALL cover no question: a line that names only a notice SHALL count as uncovered, like a line that names no token.

#### Scenario: Five questions, one token
- **WHEN** the final message holds five question lines and only one of them names `=osb4`, an open question
- **THEN** four question lines count as uncovered

#### Scenario: A token elsewhere in the message
- **WHEN** the final message names `=osb4` on a line of its own and asks `Which schema should I keep?` on another line
- **THEN** the question line counts as uncovered

#### Scenario: Questions that are not lines of the message to the owner
- **WHEN** the only `?` endings are inside a fenced block, on a quoted line, inside an inline code span, or in a message to a subagent that is not the final message
- **THEN** no line counts as a question line

#### Scenario: A question that names only a notice
- **WHEN** the board holds the open notice `osb7` and the final message ends with `The release is out. Shall I announce it? =osb7`
- **THEN** the line counts as uncovered, the turn continues once, and the text quotes the line and says that a notice asks the owner nothing

#### Scenario: A question that names an ask and a notice
- **WHEN** the board holds the open notice `osb7` and the open approval `osb8`, and a question line names both
- **THEN** the line counts as covered

#### Scenario: A notice the owner answered
- **WHEN** the owner answered the notice `osb7` by its token and a question line of the final message names only `osb7`
- **THEN** the line counts as uncovered
