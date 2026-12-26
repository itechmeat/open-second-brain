# Design

## Context

The task board stays empty. Over four weeks its tool was offered in 847 sessions and called in 6. The board is meant to fill and move without anybody being asked. The change `capture-own-words` gives it the place to do so: a worker that runs after every captured event and that no host waits for.

The principle changes from "capture is the agent's call" to: a card is written from work that was seen, with the person's own words as its source.

## What a user sees

| Situation | Before | After |
|---|---|---|
| The person asks for work and it is done and committed | the board stays empty | a card in Doing, then in Done with the commit's subject |
| A session ends with work not committed | nothing | the card waits in To do and says so |
| The person asks a question | nothing | nothing |

No command, tool, setting or skill is added. `board.capture` turns it off with the other sources.

## Decisions

**Decision 1: what is seen.** Work in a git checkout on a request that the transcript marks as typed. Work is one of these:

1. an edit tool changed a file: the transcript holds the answer of the call, and it is no error; a call without an answer does not count;
2. the shell ran `git commit` without an error, and a branch of the repository gained a commit since the prompt.

Of 160 typed turns read for this design 39 met the first and 22 more the second; two further turns edited files outside git. A question, an explanation and a search meet neither and make no card. No wording is interpreted, so no language matters.

**Decision 2: who counts.** Only a request with the mark `typed` names a card; work in a later turn nobody typed, such as one a notification starts, counts for the last typed request. A child session, a delegated agent, an automated run, a headless session and a session the capture boundary ignores make no card. Hosts whose adapter cannot set the mark make none; that is every host except Claude Code at the time of this change.

**Decision 3: where it runs.** In the outbox worker, after the capture and, at the end of a session, after the parts of that end, in the time they leave. No hook loads a file more, and no new hook exists. A hook that captures an event itself does not look, because a host would wait for git: with the hand-over switched off, with a full outbox and when no worker can be started. The next run of a worker catches up on the sessions already recorded. Nor does the worker look after an event that shows nothing: one that names no transcript, one of a child session or a delegated agent, and the end of a session nobody typed a request in. For those the board is not loaded at all. For each session with an event the worker looks after, a headless one included, on a host that marks typed requests, it keeps a small device-local record: session, transcript path, position, working folder, the place its settings are read from, tool calls without an answer yet with the file each names, and of its work the checkout, the time of the prompt, at most 64 changed paths and the identity of the card. No prompt text. The record is kept before the board is written: written after it, a card could be closed and, after a crash, be made a second time from the same turn. Each worker run looks at the open records of this device, at most 16, each at most once a minute (the session whose turn or whose own end is reported is looked at at once), and reads a transcript on from its position, at most 8 MiB in one look. All that git is asked in one run shares one time budget of 30 seconds (`OBSERVED_GIT_BUDGET_MS`), or less when the caller has less (`gitBudgetMs`): when it is used up nothing moves, and the next run asks again, beginning with the sessions not looked at. A session that ended is looked at until its transcript was read to the end. A quarter of the working turns measured ran for more than an hour and a half; their card appears as soon as any session on the machine has an event a worker looks after, and at the latest at the end of the turn.

**Decision 4: one card for one piece of work.** The first working turn makes a `request` card in Doing. Its title is the first line of the prompt after `personWords` and after its private regions are taken out, cut at a word; its quote is one span of that line, checked against the transcript before the write. A line that held a credential or a sign-in secret is not used. What of a request may be shown is decided by the settings of its own session's place, whichever session the worker was started for; when they cannot be read or are gone, the session waits for a later look, also when the ones gone are missing at its own next event. A session captured where there never were any is read by the defaults. The project of the card is that of the folder of the first changed file, or of the top of the checkout when that folder is gone or the work is a commit only. Later working turns of the session join the card while it is open; after it is Done, the next working turn makes a new one. A prompt of one word cannot be quoted ("continue"): it joins the open card, or the last typed prompt that can be quoted is used, or no card is made.

**Decision 5: how it moves.**

1. To Done: the turn is over (the host reported its end, a newer typed prompt follows, the session ended or its transcript was still for 12 hours), a branch commit since the prompt touches one of the paths, and none of them has uncommitted changes, in every working tree of the repository the work touched. The work and the end of its turn are taken as the transcript stood when the worker read it: a change made while it asks git is seen by git alone. Work on more than 64 files asks for the whole checkout: then no file of it may have uncommitted changes. A commit in the middle of a running turn closes nothing. The evidence is the commit's subject, with secrets hidden.
2. A commit counts as made since the prompt by its author's date, so a rebase of older work does not count. A commit of the session itself that replaces an earlier one (`--amend`) counts by the date of the replacement.
3. To To do, with a note of what is open: the session ended, or its transcript was still for 12 hours, and the work is not Done. The note counts files; it names none. A card does not go to Done while a child card of it is open or while the work changed a file of another repository, which is not asked; the note names that cause. A commit of the session counts as such work when it is in the repository of the folder the session works in or worked in before; one made elsewhere is not seen. Work in more than eight further working trees of one repository is treated in the same way and noted in the same words. A linked tree whose files are there and which git does not know any more holds the card back as well. Once the children are closed a later look closes the card. Files in no repository are left out.
4. Back to Doing from To do: the session works again.
5. The device record keeps the repository's common folder. When the folder of the work is gone, as a linked working tree is after its removal, the commits are asked there, nothing counts as uncommitted, and a commit since the request that touches a file of the work closes the card. Without such a commit the card goes to To do when its session ends, and its note says that the folder is gone.
6. A record is looked at for 7 days after its last change, so a commit made by hand the next day still closes the card. Then it goes; when its card is still in Doing it gets one last look first, which takes the session as ended and moves the card to Done or To do; when git gives it no answer, for want of time or because its run failed, the card goes to To do with a note that says so. A last look that fails otherwise, or that lost its record to another worker, is repeated for 7 more days. So a card stays in Doing only when its transcript is gone or rewritten, when every last look of those days failed, when capture was switched off meanwhile, which removes the records, or when another hand put it there (decision 6).

Done means that the work is committed. A merge, a release and a deploy are not awaited, because the board cannot see them on every project; the evidence says what was seen.

**Decision 6: hands off.** The rule touches only cards it made, and only while nobody else changed their column. When a person or an agent moves, closes, defers or undoes such a card, the rule never moves it again. While it is open, all later work of the session joins it, on new requests too, and it stays where it was put; when it was closed or deferred, the session gets no further card until the person types a new request. Whose move was the last is read from the records applied to the card at that point of the fold, not from what the writer had seen. A move of the rule that the writer of a hand's record had not read is judged after that record: a move by hand of the same moment wins, and the card, its claims, its proposals and a later undo are the same whichever record is ordered first. So every action of a hand on a card names the lifecycle its writer read; a record that names none (evidence a capture adds, a merge proposal, the undo of an edit, a record of an earlier version) keeps its place. An undo that changed no column names the lifecycle only as what was read: it conflicts with nothing and settles no conflict. A move of the rule that was refused stays refused, whatever is written later. Once a session captured or claimed a card through the tool, it gets no new one from observed work; a card made before that stays.

**Decision 7: permission.** `BOARD_RULES` gains `observed`. It may create a `request` in Doing with a checked quote, move its own card between Doing and To do with a note, and close its own card as done with evidence. Everything else stays refused, in the same table, for this rule too. Whose card it is, and whose move was the last, the fold tells the table from the records it holds, not the record that asks. The record kinds create, close, note and evidence accept the field `rule` for this name; move has it already. Evidence of the rule is well-formed and refused by the table. A model still only proposes.

**Data and older versions.** New records use the existing kinds with the new rule name. An older version leaves out a record it does not know (it lists every record of the rule as malformed), so a server still running from before the update shows the board without these cards until it is restarted; the existing notice about an outdated server says so. Nothing is rewritten, and an older version writes its own records as before. The first test of this change proves this against the recorded older rules.

**Privacy.** Cards go to the private partition of this device, as every card does. Without the partition nothing is recorded, the device record included. With `board.capture` off the next event the worker looks after removes the records. Titles reach only the surfaces that show cards already, at local reach. Text the person marked as private is in no title, quote, note or record.

**Capture health.** The line "nothing captured yet" counts these cards, and names the hosts that make none.

## Modules and doors

| Place | Change | Imports, loads, census |
|---|---|---|
| `core/board` | group `observed`, opened on demand; permission table; rule name | reads turns and git through what its caller passes in, so `module.json` gains nothing |
| `core/brain/sessions`, `core/paths` | an adapter tells which tool calls failed; turns read on from a position; `shownLines` and `shownText`, what a card may show of a request and of a commit | additive marks, a turn without them keeps its shape |
| `core/project-history` | one bounded read in the group `repository`: commits since a time with their paths, on branches, and which of some paths have uncommitted changes | its own git reader |
| `hooks/lib/capture-worker.ts`, `hooks/lib/capture-observed.ts` | the worker asks what an event shows, and opens the group after a capture | the short route does not change |

The device record is a new write to disk and enters the census of writes. Leaving or losing the private partition removes it with the other device records of the board. The transcript is read by the worker of the same user on the same device; no reader of private pages is added.

## Windows and macOS

1. A tool names a file by a native path, git by one with `/`, relative to the repository. Both are brought to the form of git before they are compared, with the case rule git itself reports for the checkout (`core.ignorecase`).
2. A checkout reached through a link (`/tmp` on macOS) is compared by its real path.
3. The device record is replaced by rename; a failed rename leaves the old record, and the next run reads the same lines again.

## Failure cases

| Case | Result |
|---|---|
| Transcript gone or rewritten | the device record is dropped, the card stays |
| Transcript not there yet at the first event | the record waits for it, and the first turn still gets its card |
| Rebase, amend, squash | judged by the author's date and by paths, not by ancestry, so a rewritten commit first made since the prompt counts; work folded into an older commit counts only when the session's own `git commit` did it |
| Two sessions in one checkout | each has its own paths; a file both changed closes both cards once it is committed |
| Worker killed between the device record and the card, or behind the card | the next look makes the card from the record, or finds it by its retry identity, so no second one is made; the identity holds the working turn, so a later turn with the same title gets its own card |
| Two workers at once, because one was wrongly judged dead | every event and every look counts the record on; a look that finds another count at its end keeps nothing, and the lines are read again |
| The record expires with the card in Doing | one last look (decision 5) |
| The working tree of the work was removed | the commits are asked in the repository's common folder (decision 5) |
| The whole repository was removed | To do at the end of the session, with that note |
| Session started in a folder below the top of the checkout | the top is resolved first |
| File names outside ASCII | git gives them unquoted, ended by a zero byte |
| Git does not answer within the budget of the run | nothing moves; the next run asks again, the sessions not looked at first |

## Verification

| Statement | Level | Pair | Fault the check must catch | Check |
|---|---|---|---|---|
| Work on a request the person typed is a card while the session still runs, without a call of the board tool, and a session has at most one open card from observed work, those another hand opened again aside | protocol | a typed request and an edit: one card in Doing before the end; a question: none | a second worker run makes a second card | `verification/observed-work`, invariant `oneOpenCard`, with control and witness; property in `tests/verification/observed-work/properties.test.ts` |
| A card goes to Done only when a commit since the request touches a file of the work and no file of it has uncommitted changes, and to To do when its session ends before that | protocol | one of two files committed at the end: To do; both: Done | Done at the first commit | `verification/observed-work`, invariant `doneIsCommitted` |
| The rule moves no card it did not make, and none that another hand moved | protocol | Done undone by the person, then a further commit: the card stays | the last hand is not asked | `verification/observed-work`, invariant `handsOff`; `tests/core/board/permissions.test.ts` |
| A request, a private region or a secret of a session is in no record of the device, and a private region or a secret in no card | law | a request with a private region beside it: the region is nowhere; without tags: the same title | the title is taken from the received text | property in `tests/core/board/observed-privacy.test.ts` |

A session that runs an older version than the installed one is told so already (`outdated-session-notice`); nothing is built for it here.

A new model folder `verification/observed-work/` holds the protocol. Its states: the column of a card and whose move was the last, the paths of a session, which are changed and which are committed, the session running or ended, the position read. Its actions: ask, edit, commit, edit by hand, end, resume, look, late look, crash between the device record and the card, a move by another hand.

## Left out

1. Work outside git, and shell work without a commit. It leaves no fact that can be checked.
2. Automatic cards on hosts other than Claude Code. Their logs do not say who typed a prompt.
3. Merge, release and deploy as the meaning of Done.

## Rejected alternatives

1. A gate that refuses tools until the work is declared: costs every turn a call and relies on the agent's judgement.
2. Refusing the end of a turn until cards are updated: disturbs the person for bookkeeping.
3. A model that reads prompts and closes cards: a guess, and a cost for every turn.
4. A card for every prompt: most prompts are questions.
5. A hook on every tool call: a process for every call, while the transcript holds the same facts.
6. Repeating the instruction to agents: six sessions of 847.
