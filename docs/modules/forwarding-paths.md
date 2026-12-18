# Forwarding paths

This register names every shim and forwarder of the kernel door sweep that remains after the sweep. It is a live document, not a historical record: a change that removes a registered path deletes its row, and the test of this file fails for a retained path of the archived scope list that has no row. Inner kernel files are no forwarding paths and have no row. A mixed forwarder is listed while it forwards a name from the door.

The table has one row per path, sorted by path. The columns are:

- `Path`: the repository-relative source path.
- `Kind`: `shim` for a validated relocation shim, `forwarder` for a file that forwards names from a declared door and holds nothing else, or `mixed forwarder` for a file that forwards names from a declared door beside its own statements.
- `Reasons`: each reason that keeps the path with its importer count, sorted, such as `form 1, withheld 119`. `open-change` carries no count.
- `Importers`: the number of distinct importing files across both graph lists. Each importer file is counted once per path, under the first reason in the order `test-inner`, `form`, `declaration`, `boundary`, `withheld`, `load`, `cycle` among its kept statements to that path. For a mixed forwarder only the statements that request a forwarded name count, a form statement included. The counts of the reasons other than `open-change` add up to `Importers`. `Importers` is 0 only on a row whose reasons hold `open-change`.
- `Details`: the withheld names, the unsupported forms and the pull request numbers of `open-change`, each pull request written `#<number>`.
- `Recorded`: the ISO date of the pull request that retains the path.
- `Ends when`: the condition that ends the row: for `withheld`, each importer counted under it stops requesting the withheld names, for example once the change that claims its file supplies the explicit instant or root through the door; for `form`, the owner of that importer rewrites the use; for `declaration`, a change to that declaration lists the door's module or drops the exception, and a later sweep retargets the statement; for `boundary`, the importer's unit is declared or the importer leaves the entry unit or `src/core`; for `load`, the door stops adding it, or the file loses the effect; for `cycle`, the cycle is cut; for `open-change`, that pull request merges or drops the import, and the next sweep removes the path.

## Register

| Path | Kind | Reasons | Importers | Details | Recorded | Ends when |
| --- | --- | --- | --- | --- | --- | --- |
