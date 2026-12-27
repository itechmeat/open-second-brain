# Proposal

## Why

Two things of the pulse board of 2.3.0 bother the owner.

1. A project is shown by the key the board made from its folder's name. The repository of the owner's front-end project is shown by its folder name, lower case and with a dash, where the owner wants to read the project as it is called in speech. Nothing today changes what a reader sees: the project record's `name` is the folder's name, frozen at the first write, and `rename` changes the letters of the tokens only. A project is printed on the Markdown page, the web page, the text listing, the session block, the prompt hook's lines, the tool's answers and the trigger payload, so a display name has to reach every human reader, not the page alone.
2. The update to 2.3.0 takes over the groups 2.2.0 wrote, and the first write from a folder that resolves to no project moves that folder's 2.2.0 items into "Outside projects" without a word to anyone. The move is one-way: the first adoption holds. Today this waits for a group an agent created by mistake; its two items were raised again in the right project, and the old group moves into "Outside projects" at the first write from that folder.

The owner approved both for the patch release 2.3.1: a display name of a project, set by the owner and shown wherever a reader sees the project; and a refusal of the silent move when it would carry open or answered items, with an owner's command that places such a group where the owner says.

## What Changes

1. **The display name.** A shared setting of the pulse board, `pulse.project_names`: a list of entries `<key> <name>`, split at the first ASCII space, the key a project's key by the board's key rule, one name per key, folded per entry so two machines that name two projects keep both. A name is one visible line of at most 64 code points with no control or bidirectional character and at most 16 combining marks; a record that breaks the rule is ignored and the readers show what they show today.
2. **Cosmetic, never an address.** No command resolves a project by its display name: `rename`, `order` and `checkpoint --project` take what they take today, and the new commands take a project the way `order` does. So names need not be unique and no collision rule exists anywhere.
3. **Readers.** Every human reader prints the name where it printed the key or the folder name: the Markdown heading, the web page's chip, card title and notification title, the text listing, the session block's header and the prompt hook's lines. Each renders a stored name defensively. Every program-facing output keeps its fields and gains one: `display_name` in the snapshot group and the board JSON (whose `name` stays the folder name), `project_name` beside every `project` of the tool's answers, `o2b brain pulse --json` and the trigger payload. Nothing sorts by name.
4. **The owner's command.** `o2b brain pulse name <project> <name>`, `--clear`, `--json`. It reads the board and the settings whole under the board's write lock, refuses another store, and appends one entry record with human authority.
5. **The relayed form.** An agent may relay the owner's naming of its own project through `brain_pulse` with a `name` change whose quote stands in the owner's own turn of the session and holds the name verbatim. A clear is never relayed.
6. **Authority.** `pulse.project_names` and `pulse.project_order` are the owner's: `brain_settings` refuses them, the fold rejects every record of them without human authority, and the write gate denies `o2b brain pulse name` and `adopt` and the settings command's `set` and `unset` of either key under every accepted spelling. The design states what the gate cannot see. A name that would land in the private partition is refused before the append.
7. **The refusal of the silent move.** An agent's write, of any shape, that would bind its folder's 2.2.0 key into "Outside projects" while an item of that key is open or answered, wherever it is shown now, is refused whole with a text in the board language that names the owner's command. Reads and the owner's commands are never refused; a key with closed items only is adopted as today.
8. **`o2b brain pulse adopt <key> <project|q>`.** The owner binds a 2.2.0 key to a project or allows its move into "Outside projects", through the existing adoption record with human authority; tokens, the trigger's changes and the archival contract stay what the fold and the snapshot make of an adoption today.
9. **Upgrade.** The snapshot gains `settings_applied`, the settings a build applied; a snapshot that lacks one this release applies is rebuilt once, for the name and the order alike.

Not in this change, for a later release: binding a second folder to a project, merging projects, retiring a project, a line of the session block while an adoption stands.

The change ships in the patch release 2.3.1.

## Capabilities

### Modified Capabilities

- `pulse-board`: the display name as a shared setting, its rule, its writers and who may write it; names that are never addresses; every reader's label and the program-facing fields; defensive rendering; the command `name` and the relayed `name` change; the refusal of the silent move into "Outside projects"; the command `adopt`.
- `pulse-page`: the Markdown heading carries the display name; the snapshot group carries `display_name`; the snapshot carries `settings_applied` and is rebuilt once after the update.
- `pulse-session`: the session block's header and the prompt hook's lines name a project by its display name; the gate denies `name`, `adopt` and the settings command's writes of the two pulse settings, and its guarantee is bounded to what it sees.
- `pulse-trigger`: each change and each line change of the payload gains `project_name` beside `project`.

## Impact

- Code: `src/core/store/constants.ts` (`SETTING_PULSE_PROJECT_NAMES`, `PULSE_OWNER_SETTINGS`), `src/core/store/fold-settings.ts` (the owner-only rule over the set), `src/core/store/fold-setting-lists.ts` (the key as a list setting with its slot rule and entry rule), `src/core/brain/policy/settings-names.ts` (the operator-only entry); `src/core/pulse/project-names.ts` (new: the writers), `src/core/pulse/name-rule.ts` (the rule of a name and of an entry), `src/core/pulse/project-name-read.ts` (the read), `src/core/pulse/name-change.ts` (the relayed change), `src/core/pulse/adopt.ts` (the adoption record); `src/core/pulse/snapshot.ts`, `src/core/pulse/types.ts`, `src/core/pulse/read.ts`, `src/core/pulse/i18n.ts`, `src/core/pulse/session-block.ts`, `src/core/pulse/reply.ts`, `src/core/pulse/web-board.ts`, `src/core/pulse/web/shell.html`, `src/core/pulse/web-notify.ts`, `src/core/view/pulse-page.ts`, `src/cli/brain/verbs/pulse.ts` and `src/cli/brain/verbs/pulse-owner.ts` (the readers and the owner's commands `name` and `adopt`); `src/core/pulse/handler.ts`, `src/core/pulse/outcomes.ts` (the relayed change and the refusal); `src/mcp/brain/pulse-tools.ts`, `src/mcp/instruction-segments.ts`; `src/cli/command-manifest.ts`, `src/cli/brain/help-text.ts`, `hooks/lib/detect.ts`, `hooks/pulse-gate.ts`.
- Documentation: `docs/cli-reference.md`, `docs/mcp.md`, `docs/pulse-web.md`, `docs/brain-store.md`, `src/core/store/FORMAT.md`, the feature catalog.
- Compatibility: no record kind and no snapshot schema change; every new field is additive. A machine on 2.2.0 or 2.3.0 keeps a whole-list value of the setting, lists an entry record of it rejected, shows the key as before, and reads a `pulse-adopt` written by `adopt` as it reads any adoption (2.3.0) or skips it (2.2.0).
