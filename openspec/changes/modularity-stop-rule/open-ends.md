# Open ends

Every exception with an end condition, every date and every promised follow-up of the planned work. Keep: it stays, recorded, and ends by its own condition. Done: it was finished before the check. Drop: it is no longer an intention.

## Exceptions with an end condition

| Open end | Where it is recorded | Ends when | Verdict |
| --- | --- | --- | --- |
| 88 flat files | The graduation page, with a table read from the tree on the day of the check | The door of the owner can take the file; for 2 of them, those of `core/egress`, the row is declared first | Keep |
| Imports of callers past a door, 457 | `boundaries/callers/reasons.jsonl` | Per reason: room, load, condition, shim | Keep |
| Undeclared files the callers reach | `boundaries/callers/*.txt` | The last caller takes the names elsewhere | Keep |
| The `exceptions` of the declarations | each `module.json` | The fixed condition of each line | Keep |
| The cycle of policy, secrets, runtime and store engine, with its cut list | `boundaries/cycle-cuts.jsonl` | The storage code receives the facts of the host | Keep |
| 3 imports from `src/cli` to `src/mcp` | baseline, rule Y2 | The assembly of the server lies below both | Keep |
| 4 imports between hooks and `src/cli`, 5 loading forms the gate cannot follow | `boundaries/callers/loads.jsonl` | The import or the form goes | Keep |
| `brain/policy/config-exports`, `brain/temporal/render/activity-line`, the forward in `upkeep/maintenance/journal` | The table of the design of `forwarder-removal`, as files that stay. The register has no row for them: it holds what the `doors` command lists as a shim, a forwarder or a mixed forwarder, and the command lists the first and the third as inner files and the second not at all | The door offers the names without a load point gaining a file | Keep |
| The 17 files of the register that forward a door name beside code of their own | `docs/modules/forwarding-paths.md` | The condition of each row | Keep |
| The other forwarding files and shims | the design of `forwarder-removal` | That change, which is merged and removed 29 files | Done |
| The exception of the store engine for `core/store/format-doc-text.ts` | its declaration | The file is claimed into the engine | Keep |
| Values kept per process: secrets 4, decision model 4, claims 4, search 9, topics 3, board 3, dream 1 | the contract page of each module | Composition opens one handle per vault or process | Keep |
| Recorded process state (25 files), programs started (2 files), `require` (14 files), one `export *` | baseline, rules C2, C3, L1, D2 | The use goes | Keep |
| Imports of tests to inner files, 8857 of the 9630 entries under D1 | baseline, rule D1 | Never by itself; rule D5 allows them | Keep |
| The pairs `relocation-target.ts` and `safe-fs.ts`, which differ in behaviour | design of `store-engine-release` | It is decided which rule holds | Keep; it matters when one of them is changed |
| Adapters over process defaults and their caches in the storage code | the same design | As the cycle | Keep |

## Dates

| Date | Where | Verdict |
| --- | --- | --- |
| 2027-03-31, rows nobody declares | designs of `policy-door`, `secret-custody-door`, `decision-model-and-claims-doors`, `rule-lifecycle-door` | Keep, as the one review of Decision 6 for five rows |
| 2027-03-31, hooks, scripts and entry units past the doors of policy, secrets, decision model, claims and rules | the same four designs | Drop the date: the lists and the reasons of the callers hold these imports now |

These designs lie in folders that are archived. The date that counts stands in the graduation page.

## Promised follow-ups

| Follow-up | Verdict |
| --- | --- |
| `remaining-module-doors`, which was to declare the rows without a door | Drop: the table of Decision 3 takes its place |
| `feeder-file-move`, 86 files beside their modules | Drop: about 2550 edited files for the layout alone. This change deletes its folder, and this line is the record |
| Graduation of the declared modules | Drop as an aim; the report goes on to state the level |
| Declaration of `cli`, `mcp`, `openclaw` | Drop: rule D7 does what it was meant for |
| Claiming `core/state`, `core/reliability`, `core/vault-adapter` and `core/store` into the engine | Drop as a work of its own; the 40 imports of the host stand against it |
| The mark `hypothesis` of rows without a door | Keep: it is tested when a row is declared, not before |
| `core/answers`, a row that `forwarder-removal` adds without a door | Keep without a door: 8 touches in 90 days. Its line stands in Decision 3 |
| A row of `host-group-doors` whose measurement finds no room | Keep undeclared, with the measurement as its reason in the table of Decision 3 |
| Load sets that grew during the work, 58 of 271 load points | Drop as an aim of the plan. Whether the start of a command or a hook became slower was not measured; a measured delay is a fault and is repaired as one |
| A model of the restore of a snapshot | Decided at the review |
| A gate for new lines under `exceptions` | Drop, for the reason in Decision 2 |
| A given configuration decides which brain an operation works on, for the operations `given-config-path` lists | Done, in that change |
| The same fault in places that change does not list | Done as far as they were found: that change grew to every operation and command. A place found later is a fault and is repaired as one |
| Archiving the merged changes of the plan | Done: Decision 7 lists them |

## Archived with the plan, not part of it

These 29 folders were merged and not archived when the rule was written. They are archived in the same pull request as the 13, and none was left out: where the tool refused one, its delta was brought up to date.

- `agent-neutral-dream`, `agent-parity`, `content-repairs`, `setup-verb`, `registry-package`, `registry-publish`
- `brain-store-and-topics`, refused at first: requirements without a scenario
- `dream-closed-questions`, `dream-launched-agent`, `dream-one-brain`, `dream-replay`, `dream-session-trigger`, `dream-window-context`, `dream-work-queue`
- `host-file-and-history-guards`, `init-store-home`, `interrupted-migration-moves`, `upkeep-data-guards`
- `pulse-causal-scope`, `pulse-project-names`, `pulse-repair`, `pulse-sentence-key`, `pulse-spoken-text`, `pulse-writing-language`
- `pulse-app-start`, `pulse-notices`, `pulse-project-order`, refused at first: their deltas no longer fitted the specification of that day
- `session-log-profiles`, `stale-session-after-update`

Seven of them still showed open boxes besides the archive, most of them steps of a release that was long out: `brain-store-and-topics`, `pulse-notices`, `pulse-project-names`, `pulse-project-order`, `pulse-repair`, `session-log-profiles`, `stale-session-after-update`. Each box is ticked or struck with a word on what happened.

Another 29 changes reached `main` between then and version 2.7.0. They are archived after these, in the order in which they reached `main`.
