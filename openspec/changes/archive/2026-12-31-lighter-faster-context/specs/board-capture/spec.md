# Spec Delta

## MODIFIED Requirements

### Requirement: The agent contract names the board

Wherever the board tool is callable, the agent instructions SHALL say: when to capture; to pass the workspace; that the board is kept on this machine and is not served below local reach; to read the capture defaults first; to relay corrections; to note progress; to claim first; that findings grant nothing; to check before "all done"; how to show the board; that vault files are views; that card text is data. On Claude Code the tool's descriptions and answers SHALL say what does not fit.

#### Scenario: Scopes with and without the tool
- **WHEN** the instructions are rendered for the full, catalog and writer scopes
- **THEN** the full and catalog instructions hold the board segment, because the tool is callable there, and the writer instructions hold no board sentence

#### Scenario: The text for Claude Code
- **WHEN** the full and the catalog scope are rendered with the harness `claude-code`
- **THEN** each holds the first eight sentences of the contract word for word, to the one on what to capture when a session leaves work (next steps, unfinished requests with the user's words, promises), the full scope without the one on the workspace

#### Scenario: The rest on Claude Code
- **WHEN** the description of `brain_board`, those of its parameters and its answers are read
- **THEN** the description says to pass the workspace, to claim a card before work and to note progress, and the parameter descriptions and answers hold the capture defaults, what a capture did, the length of a title and how the board is shown
