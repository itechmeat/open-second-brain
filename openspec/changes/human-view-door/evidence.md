# Evidence: human-view-door

Each run removed the named behaviour in a disposable copy of the tree, ran the test file with `bun test --isolate`, and restored the copy. Without a removal every file passes. File names without a folder lie in `src/core/view/`, test names without a folder in `tests/core/view/`.

## Safety tests (tasks 1.1 to 1.3)

| Row | Behaviour removed | Test | What failed |
| --- | --- | --- | --- |
| G1 | the look at the role under the lock, in `render.ts` | `writer-under-lock.test.ts` | the moved role: the pass answered `rendered` instead of `not-writer` |
| G2 | the check that the partition is held, in `view-records.ts` | `private-pages.test.ts` | the refused edit: a blob in a `private` folder of the store held the word; the appender refuses the record, not the blob |
| G2 | the privacy verdict of an edit, in `view-records.ts` | `private-pages.test.ts` | both cases of a private edit |
| G3 | the region check of log events, in `pages.ts` | `private-pages.test.ts` | a note, and a decision with its choice or its title marked |
| G4 | the region check of lane entries, in `lane-view-pages.ts` | `private-pages.test.ts` | a report by text and by title, a source by text |
| G4 | the check of reserved fields, in `lane-view-pages.ts` | `private-pages.test.ts` | a reserved report and a reserved source |
| G5 | the read of the shared partition alone, in `render.ts` | `private-pages.test.ts` | a private topic item and a private topic |
| G5 | the region check of topic records, in `render.ts` | `private-pages.test.ts` | a topic item with a region |
| G6 | both region checks of a board decision, in `decisions-page.ts` | `private-pages.test.ts` | a marked question and a marked reply; with one check left each still holds |
| G7, G8 | the admission of an edit, in `view-records.ts` | `frozen-vault.test.ts` | the machine that keeps its pages, view folder inside and outside the vault, frozen and with the gate held; on a switched machine the store refuses by itself |
| G9 | the configuration given to the agent, and to the view folder, in `auto-render.ts` | `tests/contract/view-two-vaults.test.ts` | the writer named in the records, and the missing page |
| G10 | an agent name kept from the first pass, in `auto-render.ts` | `tests/contract/view-two-vaults.test.ts` | the second brain named the first one's agent |
| G11 | `rules.md` left out of the guard's list, in `src/core/rules/gates/view-guard.ts` | `page-names.test.ts` | the file the guard does not know |
| G11 | a page added to `render.ts` alone | `page-names.test.ts` | the page of no known kind |

The check of a private item in `topic-pages.ts` changes no page of a pass, which reads the shared partition only. It serves the page `o2b topic show` prints, where its caller asks for private items or not.

The page of the pulse board shows what the stream of the board holds. The board refuses a private region at its own write, so a marked text reaches `pulse.md` only from a record written past that refusal; this change leaves it.
