# Tasks: pulse-project-order

Read the root `CLAUDE.md` first, then this change folder: `proposal.md`, `design.md` (decisions D1 to D10), the three spec deltas under `specs/`. The change ships in the patch release 2.3.1, one pull request, one commit, with one changelog entry. For every behaviour: write the failing test first, run it and see it fail, then write the code. Tests read public results only. Rules of the text everywhere: English only, no exclamation marks, "Open Second Brain" in full, no person's name, no path outside the repository, `pulse.example.org` for a host name.

## 1. The setting and the order (D1, D2)

- [x] 1.1 Tests first: `tests/core/pulse/project-order.test.ts` (new): the setting's validator (a list of 1 to 64 distinct ids of the id shape); `orderPulseGroups` (named first in order, an alias id counted as its project, unknown ids skipped, the others in today's order, "Outside projects" last unless named); the setting refused to an agent through `brain_settings` (`operator_only_setting`); an older release's fold keeps an unknown key and ignores it.
- [x] 1.2 Code: `SETTING_PULSE_PROJECT_ORDER` in `src/core/store/constants.ts` and `SETTING_KEYS`, its rule in `src/core/store/fold-settings.ts`, its operator-only entry in `STORE_NATIVE_SETTINGS` (`src/core/brain/policy/settings-names.ts`); `src/core/pulse/project-order.ts` and `src/core/pulse/group-order.ts` (new): read, apply and write the order.
- [x] 1.3 Tests first: the snapshot (`project_order`, groups in order), the Markdown page ("Outside projects" placed by the order, also empty), the board JSON, `o2b brain pulse --json` and the order of items named by spellings, all in the stored order. Code: `src/core/pulse/snapshot.ts`, `src/core/view/pulse-page.ts`, `src/core/pulse/web-board.ts`, `src/core/pulse/read.ts`.

## 2. The route (D3)

- [x] 2.1 Tests first: `tests/core/pulse/web-order-route.test.ts` (new): every refusal of D3 one by one with its status and the protective headers (`405` both ways, `401`, `403` host, `403` origin missing, other and cross-site, `415`, `429` with `Retry-After`, `413` by length and by body, `400` for each malformed body), a good write answered `204` with no body, unknown and repeated ids dropped, a list that keeps nothing writes nothing, no answer carries board text or `Access-Control-Allow-*`.
- [x] 2.2 Code: `src/core/pulse/web-server.ts` (the route and its checks, the order callback), `src/core/pulse/web-port.ts` and `src/core/pulse/watch.ts` (the callback writes the setting and checks the board at once).
- [x] 2.3 Tests first: a write through the route reaches the setting, the snapshot and the event stream's next revision (`tests/core/pulse/watch-web.test.ts`).

## 3. The command and its gate (D4)

- [x] 3.1 Tests first: `tests/cli/brain-pulse-order.test.ts` (new): letters, names, ids and `q` resolved; an unknown name refused with exit 1 and nothing written; a project named twice a usage error; `--clear`; `--json`; the page of a running service follows. `tests/hooks/pulse-gate.test.ts` and `tests/hooks/detect.test.ts`: `order` denied like `rename`, in a Bash call, an array and a Windows shell.
- [x] 3.2 Code: `src/cli/brain/verbs/pulse.ts` and `src/cli/brain/verbs/pulse-owner.ts` (`cmdPulseOrder`, `orderedProject`), `src/core/pulse/i18n.ts` (the line it prints, `en` and `ru`), `src/cli/command-manifest.ts`, `src/cli/brain/help-text.ts`, `hooks/lib/detect.ts`, `hooks/pulse-gate.ts`.
- [x] 3.3 Documentation: `docs/cli-reference.md`, `docs/mcp.md` (the setting), `docs/pulse-web.md` (the write, the drag, the token, the details); the feature catalog (`bun run catalog:build`, `bun run catalog:check`).

## 4. The page (D5, D5a, D6, D7)

- [x] 4.1 Tests first, through the DOM build of `tests/core/pulse/fixtures/web-dom.ts`: the kind icon of each kind with its label and no kind word in the row; "blocking work" on a blocking item; the marks under the token; a disclosure only on an item with more, closed by default, its open state kept across a re-render and a reconnect by item id; a reorder by pointer and by keyboard that reorders the chips and the cards and posts the order; a refused post that rolls back and says so; a tap that posts nothing.
- [x] 4.2 Tests first: the look pins changed in `tests/core/pulse/web-look.test.ts` (the kind colours as tokens with light and dark values at 3:1 against the card, used by the kind icons only; the token with one boundary in every state).
- [x] 4.3 Code: `src/core/pulse/web/shell.html`.
- [x] 4.4 See it on a fixture board at 1440 and 390 pixels wide, light and dark: the item rows closed and open, the token's states, a drag in progress. Seen in headless Chromium during the acceptance pass (D10); no real phone.

## 4a. The review round and the owner's second look

- [x] 4a.1 Findings 1 to 12 of the review, each first as a failing test (route deadline and read cap, partial board refused, the settings command gated, owner-only records in the fold, the store's identity before the commit, saves one at a time with rollback to the last confirmed order, one limit of 64, a chunked body refused before it ends, behavioural request checks, the stream readers' timers, the older-release test, the method and placement statements of `docs/pulse-web.md`).
- [x] 4a.2 Every chip moves, a group 2.2.0 wrote included (`old:<key>` in the setting, the route and the command; adoption passes its place on); a board that arrives during a drag waits for the drop; checked with a real pointer at 1440 and 390 on a board of the owner's shape.
- [x] 4a.3 The closed tail collapsed to its one line, opened like an item's details, kept open per project.

## 4b. The page as an installable application

- [x] 4b.1 Tests: `tests/core/pulse/web-app.test.ts` (new): the manifest's route, headers, fields and relative addresses, nothing of the machine in it; every icon it names answers a PNG of its declared size, the maskable and home screen icons opaque, the four under 60 KB; HEAD, a wrong method, the validator's `304`; the same refusal for the page, the manifest and the icon; the manifest `404` under the token's prefix; a started service serves the packaged files. `tests/core/pulse/web-head.test.ts`, `web-shell.test.ts`, `web-look.test.ts`, `web-server.test.ts`: the head tags, the safe-area paddings, the files beside the shell, the policy string.
- [x] 4b.2 Code: `src/core/pulse/web-app.ts` (new: the manifest and the packaged icons), `src/core/pulse/web-server.ts` (the routes, the prefix rule, the cache policy), `src/core/pulse/web-port.ts` (the packaged files loaded at start), `src/core/pulse/web-page.ts` (the policy), `src/core/pulse/web/shell.html` (the head and the safe area), `src/core/pulse/web/icons/` and `scripts/pulse-web-icons.ts` (the icons and their regeneration).
- [x] 4b.3 Documentation: `docs/pulse-web.md`, "Install the page as an application".
- [x] 4b.4 Seen in headless Chromium on a fixture board: the manifest parsed without errors, no installability error, no policy violation and no failed request, at 390 pixels in light and dark, in a tab and in a standalone window with a notch's safe area.

## 5. Checks

- [x] ~~5.1 `bun test tests/core/pulse tests/cli/brain-pulse-watch.test.ts tests/cli/brain-pulse-open.test.ts tests/cli/brain-pulse-order.test.ts tests/hooks/pulse-gate.test.ts tests/hooks/detect.test.ts`, `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `bun run pack:check`, `bun run catalog:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `openspec validate pulse-project-order --strict`. Open: strict validation passes; the rest is run by the release build on the final tree.~~ Struck: a step of the release that holds this change, which is out; no result is recorded here.
- [x] 5.2 Archive after `pulse-repair`, which adds the `pulse-web` spec this change modifies. Open: the release step. Done: archived with the other merged changes.
