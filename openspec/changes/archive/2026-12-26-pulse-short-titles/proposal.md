# Proposal

## Why

The owner's report: a title on the pulse board is sometimes so long that it does not fit into a notification, because an agent quotes a whole text in it; the description that should hold the text is drawn as a half-finished format, where a link cannot be pressed and a table is a row of characters. A summary may hold 400 code points today, and the details are read as paragraphs and flat lists only.

## What Changes

1. A new summary holds at most 120 code points. The refusal says in one sentence what to do: the essence in the summary, the rest in `details`. The limit binds new writes only: a longer summary a record already holds folds, is shown, answered, closed, moved and edited in its other fields.
2. A place of one line that cuts a summary cuts it at a word, with an ellipsis. The body of the browser notification of a moved item, the one that shows a summary, is cut too. The pages show the whole summary.
3. The details are read as a small, safe part of Markdown and drawn the same on the web page and on the Markdown page: links with the schemes `https` and `http`, tables, nested lists, bold, italic, inline code, code blocks, quotes and small headings. Everything else stays literal text.
4. The descriptions of `summary` and `details`, the server instructions, the skill, the context template and the documents say in one voice how an item is written.

## Capabilities

### Modified Capabilities

- `pulse-board`: the limit of a summary and its refusal; what details may hold; the rule that tells agents how to write an item.
- `pulse-web`: the blocks and the marks inside a line, links, tables, the body of a notification.
- `pulse-page`: the same blocks inside the quote; the text of a record stays literal apart from them.
- `pulse-session`: a cut summary ends at a word.

## Impact

1. A writer that raises an item with a summary of more than 120 code points is refused `invalid` naming `summary`, before anything is written.
2. Records, the snapshot, the board document and the change command's document keep their form. The change command's `summary` stays whole, as the item holds it.
3. `/board.json` carries the details as the agent wrote them; the page's script builds the elements from the text, with no markup insertion, no library and no change of the content security policy.
4. Documentation: `docs/mcp.md`, `docs/pulse-web.md`, `docs/cli-reference.md`, the brain-memory skill, the aider context template, `CHANGELOG.md`.
