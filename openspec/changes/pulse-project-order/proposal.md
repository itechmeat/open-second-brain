# Proposal

## Why

The owner looked at the live pulse page of 2.3.0 and asked for three changes:

1. The token control of an item (`=osb1`) draws a double outline and reads as a heavy boxed button. The owner asked for its style to be redone altogether, and for the line of words under the title (Notice, Question and the rest) to give way to coloured icons before the title.
2. Every item shows its details and its "Meanwhile" line in full, so a project with a few items fills the screen. The owner asked that these texts be hidden by default and open on a click on the item's title.
3. The projects come in the order of their first appearance on the board, fixed. The owner asked to drag the project chips above the cards to change the order of the projects, the order to stay as set, and new projects to go to the end.

The first two are refinements of the page's look. The third adds the first thing the page can change: until now nothing could be changed through the page, so it needs a write path that is at least as strict as the page's reads, and an order that every reader of the board follows, not only the browser that set it.

## What Changes

1. The token control. One quiet monospace token per item: a soft fill and no border at rest, the reply sign `=` in the accent colour, one visual boundary at most in every state (the keyboard focus ring is the only line around it), the copied state filled with the accent, a changing number drawn with a dashed edge and no fill. The marks "was `=ab1`" and "number is changing" stay readable right under it.
2. The kind as an icon. The line under the summary with the kind word and the waiting words goes. Each summary starts with a small icon of its kind, one glyph and one colour per kind (question orange, notice blue, approval green, action violet), with the kind word as its label and tooltip. An item that blocks work carries the text mark "blocking work" beside its time; "work goes on", the ordinary case, is no longer written.
3. Details on demand. An item that has details or a "Meanwhile" line shows its summary as the summary of a disclosure (`details` and `summary`); a click, Enter or Space on the summary opens the texts and a second one closes them. An item with nothing more has no disclosure and no mark. The open state of each item is kept by item id across the page's live re-renders and a reconnect.
4. The project order. A shared setting of the pulse board, `pulse.project_order`, holds the owner's order as a list of project ids (`outside` for "Outside projects"). The snapshot, the Markdown page, the web page, `o2b brain pulse` and the tool's read answer show the named projects in that order, then every project the order does not name in today's order, then "Outside projects" when the order does not name it. A machine on an older release ignores the setting and keeps today's order. The setting is operator-only: an agent cannot set it through `brain_settings`.
5. Setting the order from the page. The chips above the cards can be dragged (mouse, touch and pen through pointer events; a drag starts after a small movement with a mouse or pen and after a short press on a touch screen, so a tap still jumps to the project) and moved with the keyboard (Space lifts a focused chip, the arrow keys move it, Space drops it, Escape puts it back). A move reorders the chips and the cards at once and is saved through one new route, `POST order`, the page's first and only write; a failed save puts the order back and says so in one line.
6. The route. `POST /order` (also under the token prefix) replaces the order with a list of project ids. It takes the same token and host checks as every route, requires an `Origin` equal to the request's own origin and `Sec-Fetch-Site: same-origin` where the browser sends it, `Content-Type: application/json`, a body no larger than the largest valid order (64 ids of the longest form, an `old:` key of 64 code units with every character, the prefix and its colon included, written as a six-byte JSON escape, about 27 KB) holding exactly `{ "order": [ ... ] }`, and at most ten writes a minute; unknown ids are dropped; the answer is `204` with no body. Every other route still answers `405` to `POST`, and `/order` answers `405` to `GET` and `HEAD`. The write goes through the settings path (lock, record), the service checks the board at once, and the event stream announces the new revision, so every open tab reorders.
7. Setting the order without a browser. `o2b brain pulse order <project>...` names projects by their letters, their name or `q` for "Outside projects" and replaces the order; `o2b brain pulse order --clear` removes it. It is the owner's command: the write gate of the pulse board denies it to every agent, like `answer` and `rename`.

The change ships in the patch release 2.3.1.

## Capabilities

### Modified Capabilities

- `pulse-board`: the owner's order of the projects, stored as a shared setting, followed by every reader of the board; the verb `o2b brain pulse order` and its place in the write gate.
- `pulse-page`: the Markdown page lists the projects in the owner's order, "Outside projects" where the order puts it.
- `pulse-web`: the one write route `POST /order` and its refusals; the item's token control; the details that open on a click on the summary; the chips that reorder the projects by dragging and by the keyboard.

## Impact

- Code: `src/core/store/constants.ts`, `src/core/store/fold-settings.ts`, `src/core/brain/policy/settings-names.ts` (the setting); `src/core/pulse/project-order.ts` and `src/core/pulse/group-order.ts` (new: reading, applying and writing the order); `src/core/pulse/snapshot.ts`, `src/core/pulse/read.ts`, `src/core/pulse/web-board.ts`, `src/core/view/pulse-page.ts` (the order applied); `src/core/pulse/web-server.ts`, `src/core/pulse/web-port.ts`, `src/core/pulse/watch.ts` (the route); `src/core/pulse/web/shell.html` (the page); `src/cli/brain/verbs/pulse.ts` and `src/cli/brain/verbs/pulse-owner.ts` (the command and its resolver), `src/cli/command-manifest.ts`, `src/cli/brain/help-text.ts`, `hooks/lib/detect.ts`, `hooks/pulse-gate.ts` (the command and its gate).
- Documentation: `docs/pulse-web.md`, `docs/cli-reference.md`, `docs/mcp.md`, the feature catalog.
- Compatibility: an older release reads `pulse.project_order` as an unknown setting, keeps it and ignores it. No record kind, no snapshot schema and no board JSON field changes; the board JSON carries the groups in the new order.
