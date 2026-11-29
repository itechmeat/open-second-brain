# board-inbox Specification

## Purpose

The Inbox: candidates nobody has accepted, each backed by verified evidence with its provenance, and the only ways a candidate becomes accepted work, collapses into another card, or leaves for history.

## Requirements

### Requirement: Every candidate carries a verified source

Every candidate SHALL carry a source pointer and at least one evidence quote with its provenance (session, turn, role, span, lineage, whether checked). When the source can be read (a session transcript on this machine, a vault note on this machine), every quote SHALL be found in the turn and role it claims, whitespace and markup normalised, before anything is written; one quote not found SHALL refuse the whole intake, nothing written.

#### Scenario: An invented quote

- **WHEN** an intake of three candidates has one quote that does not occur in the cited session
- **THEN** the intake is refused naming that quote, and no candidate of the three is written

#### Scenario: A quote with different spacing

- **WHEN** a quote differs from the transcript only in line breaks and emphasis markers
- **THEN** it is accepted

#### Scenario: A quote from another turn

- **WHEN** a candidate claims a user turn for a quote that occurs only in an assistant turn
- **THEN** the intake is refused naming the quote

### Requirement: A model only proposes

Text a model wrote SHALL only create Inbox candidates, add evidence and make proposals (looks done, merge, quiet, quote missing). A model SHALL never accept, close, cancel, merge, defer or route a card, at any confidence; a routing answer SHALL change a card's topic only through trusted code that checks it first.

#### Scenario: A confident model

- **WHEN** the launched agent answers a candidate with the highest confidence and asks for it to be accepted
- **THEN** the candidate is written to Inbox and stays there

### Requirement: A card leaves Inbox three ways

A candidate SHALL leave Inbox for an open column only when a human accepts it, when an agent accepts it relaying the user's explicit words, or when the corroboration rule promotes it; a move, a claim, a close or an undo that would take it out of Inbox SHALL be judged as an acceptance. It SHALL leave for history only by dismissal (a human or a relayed request), merge, or expiry.

#### Scenario: Accept from chat

- **WHEN** the user says "yes, track that one" and the agent accepts the candidate with those words
- **THEN** the card is in To do and its history holds the user's words

#### Scenario: A move that bypasses acceptance

- **WHEN** an agent moves an Inbox card straight to Doing without the user's words
- **THEN** the move is refused and the card stays in Inbox

### Requirement: A repeat in an independent session corroborates

A candidate SHALL be promoted to To do when it holds verified quotes, each marked as a request or a promise of the user's own, from the user's turns in two sessions whose lineage roots are known and differ. Quotes from assistant turns or tool output, quotes that discuss, deny or withdraw the work, and quotes of an unknown lineage, a sub-agent or a compacted continuation SHALL not count. The promotion SHALL name both quotes on that card and SHALL apply only if they satisfy the rule in the store.

#### Scenario: Two sessions, user's own words

- **WHEN** the user asks for the same thing in two separate sessions and both quotes are verified
- **THEN** the candidate is in To do and "why" names the rule and both sessions

#### Scenario: The board shown in chat

- **WHEN** a later session displays the board, so the candidate's title appears in an assistant turn
- **THEN** the candidate is not promoted

#### Scenario: A compacted continuation or an unknown lineage

- **WHEN** the second quote comes from a continuation of the first session after compaction, or from a session whose lineage cannot be resolved
- **THEN** the candidate is not promoted

#### Scenario: A session of a host whose format does not mark sub-agent turns

- **WHEN** the second quote comes from a session of a host whose transcript format does not mark a sub-agent's turns, whatever lineage root is given for it
- **THEN** the candidate is not promoted and waits in the Inbox for a person

#### Scenario: A user turn that says no

- **WHEN** the second session's user turn says "we do not need to rewrite the parser"
- **THEN** it does not count toward promotion

### Requirement: Exact repeats collapse

A capture whose normalised title, project and debtor equal an open card's SHALL become evidence on that card, never a second card. A dream candidate SHALL follow its own join rule (the same debtor and an overlapping quote of the same session turn), two dream candidates of one title, project and debtor SHALL be one card only when their quotes come from different sessions or overlap, and every other title match SHALL stay a separate candidate. The join SHALL never promote a card.

#### Scenario: The same candidate twice

- **WHEN** the dream finds the same candidate in two sessions
- **THEN** one card holds both quotes

#### Scenario: One session says the request twice

- **WHEN** one session holds the same request in two turns whose quotes do not overlap
- **THEN** they stay two candidates

### Requirement: Similar cards produce a merge proposal

Two open cards with the same project, or both without one, with similar titles, SHALL produce a merge proposal shown on both; only a human or a relayed request SHALL merge them, and acknowledging the proposal SHALL keep both cards and close the proposal.

#### Scenario: A proposal is not a merge

- **WHEN** a merge is proposed for two cards
- **THEN** both cards stay open with the proposal shown until the user merges them or acknowledges the proposal

#### Scenario: Keeping both

- **WHEN** the user acknowledges the merge proposal
- **THEN** both cards stay open, the proposal is closed, and the pair is not proposed again while neither title changes

### Requirement: Unaccepted candidates expire to history

An Inbox card with no record for the expiry days (30 by default) SHALL go to history as expired; nothing SHALL be deleted, and accepting or undoing SHALL bring it back. An accepted card SHALL never expire, and an expiry written before the threshold SHALL not be applied. No expiry SHALL be written while the card's records cannot all be read.

#### Scenario: Expiry

- **WHEN** an Inbox card has had no record for thirty-one days and the dream pass runs
- **THEN** it is in history as expired and still readable with "why"

#### Scenario: Accepted cards do not age out

- **WHEN** a To do card has had no record for a year
- **THEN** it is still in To do

#### Scenario: An expiry while a shard cannot be read

- **WHEN** an Inbox card has had no record for thirty-one days as far as this machine can read, a shard of this device's board that may hold a later record of it cannot be read, and the dream pass runs
- **THEN** the card is not expired, and it is judged again on the first pass after the shard can be read

### Requirement: Generated text is never a source

Files rendered by Open Second Brain (the board family in the view folder and the HTML page) SHALL never be a source of a candidate. A quote that lies in tool output of a session, in a user line the host wrote, or that carries a board identity, SHALL never back a candidate; a board rendered into a session SHALL never corroborate one; a candidate an assistant turn repeats from a closed card SHALL be refused, while the user asking for it again later SHALL be a new candidate.

#### Scenario: A source in the view folder

- **WHEN** an intake cites a card note in the view folder, or `board.md` when the view folder is the vault root
- **THEN** it is refused as a generated source and nothing is written

#### Scenario: A board printed in a session

- **WHEN** the dream's agent proposes a candidate quoting a card line that the board tool printed into the session
- **THEN** the candidate is refused, and nothing is written: as `quote-missing` when the session is read through a session adapter, which gives no turn of tool output, so the quote is found in no turn; as `generated-source` when the quote is claimed for a tool turn, or lies in a turn whose role is `tool` in the turns given

#### Scenario: Text the host wrote into a user line

- **WHEN** the dream's agent quotes a user-role line that the host or a model wrote (a slash command's expansion, a skill's body, the summary of a compaction), and in two sessions of different known lineage roots the only requests are such lines
- **THEN** each candidate is refused as a generated source whatever role its quote claims, nothing is written, and no card is promoted

#### Scenario: A board copied into the assistant's prose

- **WHEN** an assistant turn restates the board with its identities in its own words and the dream's agent quotes it
- **THEN** the candidate is refused as generated, and a closed card in it does not come back

#### Scenario: The user asks again

- **WHEN** a card was cancelled and in a later session the user asks for the same work in their own words
- **THEN** a new candidate is written whose "why" names the cancelled card

### Requirement: Talk, passing dates and findings go to Inbox

"We should" talk, dates mentioned in passing, review findings and anything the dream finds SHALL reach Inbox only, each with its quote, and SHALL never be injected at session start, listed in briefs or raised as triggers.

#### Scenario: A date mentioned in passing

- **WHEN** a candidate "the lease ends in March" is recorded with a due date
- **THEN** it is in Inbox, absent from session-start text, from the today and weekly lists and from triggers
