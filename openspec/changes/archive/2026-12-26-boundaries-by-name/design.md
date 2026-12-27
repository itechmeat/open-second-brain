# Design: boundaries by name

## Context

One idea in four places: when a boundary is given wrongly, the program says so instead of acting on a wider one.

| Situation | Before | After |
|---|---|---|
| `o2b brain writes --since="$FROM"` with an empty variable | the whole list, exit 0 | `error: --since was given without a value; give it one or leave the flag out`, exit 2 |
| `o2b mcp --api-key="$KEY"` with an empty variable | a server without a key | refused, exit 2 |
| Notes under `.ssh`, `.aws`, `.gnupg`, `.hg` inside the vault | found by search | never indexed, not written by the note tools or an import, whatever the settings say |
| `vault.ignore_paths: []` | `.git` is indexed too | as the user wrote it, but never the fixed core |
| A link in the vault that leads into `.git` | its notes are found | not followed |
| `o2b init --vault ~` | the home folder becomes the vault | refused by name, with the advice to name a folder inside |
| A vault that already is the home folder | works | works; the doctor warns about it |
| An agent's record for an owner's setting, from another program | counts while the owner has none | ignored |

Nothing changes for a user who gives no blank value and has no notes in key folders.

## Goals / Non-Goals

**Goals:** a named refusal at each of the four boundaries; no present setup stops; no command, hook or tool loads another file.

**Non-Goals:**

1. Blank values of positional arguments: commands refuse those one by one today.
2. An approval for a refused folder. The list is short and closed, and each entry has an obvious way out, a folder inside it.
3. Judging every ignored folder through links. A user who links into a folder they ignore may mean it; only the core and the held-back folders are judged by the real place.
4. Key files by name. The walkers read `.md` only, and names prove nothing.

## Decisions

### D1. The parser refuses the blank

`parseFlags` refuses an empty or white-space value of a `string` or `string-array` flag before it looks at anything else, unless the flag's schema says `blank: true`. All commands read their flags there, before they open a brain, so one place serves them all.

1. The marked flags are a closed list held by a contract test: `--agent-scope` (`search query`, `expand`, `plan`, `brain sgrep`), `--device` (`brain writes`), and on the board `--project`, `--due`, `--topic`, `--parent` and `--waiting-for`. The board has one flag schema for all its actions; a marked flag that is blank under an action that has no use for it is refused by the board's own check of unread flags, or by the action. A mark stays only where a blank does something that a test shows.
2. The exit code is 2 everywhere, `o2b brain` included. The error is `BlankValueError extends CliError`; `src/cli/brain.ts` returns 2 for it and keeps 1 for its other usage errors.
3. `--config` is read by the router before the command is known. The router treats a blank as none, the parser refuses it a moment later, before a brain is opened.
4. `src/cli/discipline.ts` and `import-claude-memory.ts` read their arguments themselves and get the same refusal in their own reader.
5. `normalizeFlagString` stays: it still trims, and values that come from the environment or a file still pass through it. A blank environment variable means "not set", as before.
6. `o2b brain digest --silent-if-empty` answers an empty digest with exit code 2 as well. The message on stderr tells the two apart, and the documentation says so.

7. A command that only the owner may run refuses an agent before it reads its flags, so an agent sees that refusal, with exit code 1, and not the blank.

A mark in the schema and not a list of names in the parser: the parser does not know the command, and `--project` means something else in other commands.

### D2. A fixed core of folders

One frozen list, `CORE_FOLDERS` in `src/core/fs/vault-layout.ts`: the store's folder, `.git`, `.hg`, `.svn`, `.jj` and the seven folders that hold keys, `.ssh`, `.aws`, `.azure`, `.gnupg`, `.kube`, `.docker`, `.password-store`. The vault scope takes it as `VAULT_CORE_IGNORE`, beside the defaults in `src/core/brain/policy/vault-scope/defaults.ts`.

1. `buildScope` adds the names the user's list lacks, where it adds the store's folder today. Every reader that goes by the scope follows without a change of its own, and `o2b vault inspect <path>` names the rule as for any other folder.
2. `admitToIndex` refuses a path with a core name in it, reason `fixed-core`. It is the one decision no setting reaches, and both walkers ask it already.
3. Both walkers ask `admitToIndex` a second time with the real path of a link, or of a folder below one. They compute that path today to keep the walk inside the vault. Links to every other place inside the vault work as before.
4. `resolveNoteTarget` reads where a target really lands, to refuse the brain's own folder. The same step asks for the core, for the path as given and for the real one, without the case of letters, so no note tool writes there through a link or another spelling. The import of a graph and of an OKF bundle ask the same for each page of the file, and the plan of an ingest for the folder it starts from.
5. `src/core/vault.ts` walks the vault for page lists with a skip list of its own (`DEFAULT_SKIP_DIRS`): the page query of the tool server, `o2b index` and the OpenClaw plugin read through it. The same list of the core joins it, and every list a caller passes instead.
6. `node_modules`, `.obsidian`, `.trash` and `.stversions` stay defaults a user may give up: they hold no secrets, and some people do index them.

The seven names that hold keys stand beside that list as `KEY_FOLDERS`, because D3 asks for them alone. Both lists leave by the door `core/fs`, which every module may import, the kernel included.

On a file system that ignores case, `.SSH` is another spelling of the same folder. Windows also drops dots and spaces at the end of a name. `admitToIndex` therefore ignores both for the core, on every system; the user's own rules stay exact.

### D3. Folders that are no vault

`broadRootReason(path, place)` in `src/core/paths/vault-pointer.ts` is a pure function over a path, its real path, the platform and the home folder. It answers one of four reasons or null.

| Reason | Folders |
|---|---|
| filesystem root | `/`, a drive (`C:\`), a network share itself |
| system folder | exactly these, not what lies in them: `/bin`, `/boot`, `/dev`, `/etc`, `/home`, `/lib`, `/lib64`, `/proc`, `/root`, `/run`, `/sbin`, `/sys`, `/usr`, `/var`; on macOS `/System`, `/Library`, `/Users`, `/Volumes`, `/Applications`, `/private`, `/private/etc`, `/private/var`; on Windows the system folder, `Program Files` and `Users` |
| home folder | the home folder itself, not what lies in it |
| key folder | a folder of the core that holds keys, and anything below one |

`/vault`, `/data`, `/srv`, `/opt` and `/mnt` are not on the list: containers and servers keep vaults there.

A folder is refused where it is chosen and kept: `o2b init` and `brain init`, `setup`, `install` and `bootstrap` for a host, `vault profile create`, `brain source add`, and `brain project link` for both of its folders. The questions of `o2b init --interactive` neither offer such a folder nor take one that is typed.

Every other command with `--vault`, the server included, goes on. One line on stderr says what the folder is and that a folder of its own is better; the output and the exit code are as for any other folder. The refusal would stop setups that work: after `o2b init` without a vault the brain is a store outside the vault, a host or a scheduled job may name the home folder at every start, and nothing on disk or in the configuration tells that the folder is in use. The same holds for a container whose home folder is `/data`. The line comes from the shared resolvers of `--vault`; a command that reads the flag by itself (`status`, `discipline report`, `secrets`, `decision-model`, `dream`, `partner`, `brain pre-compact-extract`) says nothing. `mcp token mint` warns as well: it keeps no path, and a server that runs on such a folder and requires tokens must be able to get a new one.

A folder that is a vault already passes. The signs are the store folder in it, a `Brain/` folder in it, or the same real path as the vault this machine has in its configuration, a profile, a linked project or a binding to a store. A store may lie outside its vault, and an old vault may have no identity marker, so neither the store folder nor the marker is enough alone. The vault `VAULT_DIR` names and one a store was bound to before count too, and a project that is linked already may be linked again. The signs are read only when a reason was found, so an ordinary command pays nothing. The doctor adds the warning `vault-root-broad` with the way out: move the vault into a folder of its own. A vault taken from the configuration or the environment is never refused; the doctor alone warns about it.

Commands that check or take down what is set up are not asked: `install --check`, `bootstrap --check`, `uninstall`, `bootstrap --remove`, and listing, limiting, rotating and revoking a token work for a setup that would be refused today.

The refusal: `<path> is your home folder and cannot be a vault; name a folder inside it, for example <path>/Brain-vault`. The warning: `warning: <path> is your home folder and everything in it counts as notes; a folder of its own is better, for example <path>/Brain-vault`.

### D4. The owner's settings in the fold

`rejection` in `src/core/store/fold-settings.ts` asks `countsOwnersRecordsOnly(key)`: every setting of `OPERATOR_ONLY_SETTINGS` without `guardrails.ambient_writeback` and `dream.apply_drafts`, which agents could set in released versions. A real store may hold an agent's `dream.apply_drafts: review`, which is stricter than the default; to ignore it would loosen the brain without a word. The two are named in `src/core/store/constants.ts` as `AGENT_VALUES_KEPT`, with the reason. A record of a whole block, such as `brain.vault`, sets the fields it names while no record of a single field of that block stands, so a block that holds a setting of the list counts from the owner alone as well; no command writes one. Every other setting of the list was refused to agents by the first release that had the brain store. The record lands in `rejected` of the fold with its reason, as for the owner's four settings today.

## Modules and doors

| Module | Change | New names at a door |
|---|---|---|
| `src/cli` | D1; uses of D3 | none |
| `core/fs` | D2, the two lists and the reading of a path against them | `CORE_FOLDERS`, `KEY_FOLDERS`, `foldSegment`, `inCoreFolder`, `linkTargetOf`, `relativeInside` |
| `core/brain/policy` | D2 | none |
| `core/search` | D2, the second question in the walker | none |
| `core/paths` | D3; D2 for the folder of the human view | `broadRootReason` and what reads the sign of a vault |
| `core/brain/portability` | D2, the two imports; D3, three calls | none |
| `core/sources`, `core/surface`, `core/brain/temporal` | D2, one condition each | none |
| `core/brain/doctor` | D3, one warning | none |
| `core/brain/notes` | D2: a new note, a staged note, the walk over the note folders and the change of links after a move | none |
| `core/serving` | D3, the tilde of `--vault` for a session of the shared server | none |
| `core/store` | D4 | none |
| `src/core/vault.ts` | D2, the skip list of its walk | none |

No `module.json` gains an import. No new file under `src/`: the functions go into files that are loaded today, so no load list grows. No new write to disk and no new reader of private pages. The sweep of the maintenance journal writes through the shared atomic writer now, so the register of removals and the census of writes lose or change its line; a removal that moved between functions changes its own. Built again: the OpenClaw bundle, `docs/catalog/INDEX.md`, the package list, and the snapshots of the golden store when `FORMAT.md` changes.

## Platforms

Windows and macOS ignore case in paths: D2 compares the core without the case of letters, D3 compares paths without case on both. Windows paths are judged with `path.win32` from the platform given to the function, so its table is tested on every system. Links in tests are made as junctions for folders on Windows.

## Data, old data, old versions

1. **Store records:** none new. No record is lost or rewritten. With an agent's record for an owner's setting in the store, a machine with this version and one with an older version fold different settings, so the state digests differ until the older one is updated. No program of ours writes such a record.
2. **Search index:** pages of the core leave it at the next index run, as after any change of the exclusions.
3. **Memories made from such notes earlier** stay. `o2b brain forget-source` removes them.
4. **Scripts of users** that pass blanks end with exit 2 now. The changelog says it first.

## Failure cases

| Case | Outcome |
|---|---|
| The home folder cannot be determined | the home reason falls away, the others stay |
| A path of D3 does not exist yet | judged by its text and by the real path of the nearest folder that exists |
| A link cannot be resolved while indexing | skipped, as today |
| A hard link gives a file of the core a second name in the vault | a known limit: it is one file with two names and no link to follow, so it is read and written by the second name as before |
| A link to a place below a plain file; a starter bundle merged into a folder that holds links; a state file of this machine, outside the vault, that is a link to a missing file in its core; two links on the way to one signal; a vault given through a link with a dangling link among its activation files | known limits: the first ends in the writer's own error, the others are rare and made by hand |
| A folder or file the brain makes itself (`Brain/log`, `Brain/.state`, `Brain/retired`, a ledger) is a link into the core | a known limit: a command can stop after its first write, with the refusal named, and a preview does not foresee it |
| A folder that is moved or removed whole holds a version control or key folder | a known limit: that folder goes with it |
| A name of the core in the short form of Windows (`GIT~1`) or with a stream name of NTFS | a known limit: it is not recognised as the core |
| `vault.include_paths: [".ssh"]` | nothing is admitted; the doctor's present check for an allowlist that admits nothing speaks |

## Cost

One trim for each flag given. A real path for each link, as today. Up to eleven more names to compare for each folder of an index run. The reads for the sign of a vault happen only for a folder on the closed list. The load tests keep their present pins.

## Verification

Each statement is a decision over its input, with no order of steps, so none needs a model. The related models, `ownerWins` of `verification/rule-lifecycle` and `credentialAuthority` of `verification/secret-custody`, are not changed.

| Statement | Level | Pair | Fault it must catch | Check |
|---|---|---|---|---|
| A value flag given an empty or white-space value ends the command with exit code 2 and names the flag, and nothing is written. | law | `brain writes --since=` is refused by name; without `--since` the full list | the blank is trimmed to "not given" and the command lists everything | `tests/cli/blank-flag-values.test.ts`, over every value flag of the command table |
| A flag whose blank value has a meaning keeps it, and those flags are one declared list. | law | `brain writes --device ""` lists the records without a device; `brain writes --path " "` is refused | a mark is lost, or a flag is marked that has no such meaning | the same file, the closed list |
| A flag that is absent keeps its default: `brain writes` without `--since` lists every record. | example | as in the first row | the refusal is raised for an absent flag | the same file |
| No list of the user and no allowlist brings the core back, and neither the index walk, the walk over the note folders nor a page list of the vault enters it, by name in any case or through a link; every path outside the core is judged as before. | law | `vault.ignore_paths: []` with `.ssh/notes.md` and `node_modules/notes.md`: the first is not walked, the second is | the user's list replaces the core together with the defaults; the name of the link is judged, not its place | `tests/core/vault-scope-core.test.ts`, a property over generated trees, links and lists, with the present matcher as the reference; `tests/core/brain/note-walk.test.ts` and `tests/cli/vault-core-listing.test.ts` for the two others |
| A file system root, a top system folder, the home folder and a key folder are each refused by name where a vault, a source or a project is chosen and kept; a folder inside the home folder, and a folder that is a vault already, are accepted. Every other command goes on, and one that takes `--vault` by the shared rule writes one line of warning. | law | `o2b init --vault` with the home folder is refused; `o2b mcp --vault` with it starts and warns | only the text of the path is judged and a link to the home folder passes | `tests/core/broad-root.test.ts` for the table, `tests/cli/broad-root.test.ts` for the commands |
| For every setting only the owner sets but two, for every whole block that holds one, and in every order of the records, the fold with an agent's records equals the fold without them. | law | an agent's record alone for `vault.ignore_paths`: the default holds; the owner's record: its value holds | the fold asks the former list of four settings | `tests/core/store/fold-settings-owner.test.ts`, a property over records and orders |

## Rejected

- Refusing blanks in `normalizeFlagString`: it is called after commands have opened a brain, and it also serves values from the environment.
- A check in the router over the command table: it would load the table at every start.
- Refusing a broad vault wherever it is resolved, or at every explicit `--vault`: running setups would stop at an update, because a store outside the vault leaves no sign in the folder.
- A stored approval for a broad folder: one more thing to keep, list and revoke, for folders nobody needs.
