# Design

Measured on the tree of `store-engine-release`, where a move of all 129 files was carried out on a scratch copy: the type check passed and all load sets were equal. The move of these 86 files alone was not carried out.

## Decision 1. One pull request, if any

The places share importers. Cut by place, the four largest would touch about 1000, 1000, 700 and 1200 files, many of them twice or three times. All together it is about 2550.

## Decision 2. The places are final

Rule R3 lets a file move once. So this change has to say that these places are the last ones, and that the rows concerned stay at the level declared. If the maintainer wants the modules to graduate, this change is the wrong step: then the doors have to be made able to take the files, and each file moves with its door.

## Decision 3. Three files stay

| File | Row | What it waits for |
| --- | --- | --- |
| `intent-review.ts` | `core/rules` | The door of rules can serve its importers |
| `manifest.ts`, the rest after the split | `core/brain/notes` | The door of notes can serve its importers |
| `sdk.ts` | `core/serving` | The door of serving, which the open change of the host group declares, can take a file that opens every module |

## Decision 4. Names

A file keeps its name, except where `moves.md` gives another one because the new directory has a file of that name or the old name says nothing there.

## Alternatives

- **Leave the files, which is the recommendation.** Costs nothing. The two lists stay long, and the catalogue answers who owns a file.
- **Behind the doors with larger loads.** Up to 681 load points would load more, for the layout alone. Refused by the rule that no point may gain a file.
- **Change rule R3 so that a feeder place may be left again.** Then the 2550 files are edited now and many of them a second time later.
