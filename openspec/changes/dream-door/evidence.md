# Evidence

What was run for this change and what it showed. Figures are measurements of the merged base unless a line says otherwise.

## One configuration, with and without the scope (task 1.6)

`tests/core/brain/dream-one-configuration.test.ts` runs eleven entries on a brain while the environment names another one. The test found one entry that took no configuration at all: the list of staged bundles. It takes one now, and both of its callers pass it.

The same file runs a second time in a disposable copy whose `withConfigFile` only calls its argument. An entry that passes there needs no scope; an entry that fails there still holds a call that asks for the default configuration.

| Entry | Base, scope in place | Base, no scope |
| --- | --- | --- |
| A live pass, a second live pass, a dry pass | holds | reads the other brain |
| The scan step | reads the other brain (it takes no configuration) | reads the other brain |
| The staged forms | hold | read the other brain |
| The dream task of the maintenance lane | holds | reads the other brain |
| The state of the replay | holds | reads the other brain, through the pass before it |
| The state of the queue, the owner role, the day check with claim, outcome and status | hold | hold |

One fault outside this module was seen on the way: `runMaintenance` of the maintenance unit takes a configuration, but writes its journal and its run record to the store the environment names. It is not part of this change.

## Rules and settings through the pass operations (tasks 3.2 to 3.4)

`tests/contract/dream-operations.test.ts` takes each member away at each entry and expects the refusal by name with the brain unchanged, and it raises a refusal inside each catch of the scan, the retirement and both signal moves. The rows failed on the tree before the port, where no entry took operations.

One hundred traced routes (commands, tools and hooks on scratch brains) were compared with the merged base: exits, printed text and written files are equal, and no route loads more files than on the base.
