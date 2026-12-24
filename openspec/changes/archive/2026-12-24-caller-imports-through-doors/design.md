# Design

Marks: M measured, F forecast from the import graphs of this tree and the open door branches put together, never built. Every figure here is F unless marked, and is measured again on the merged base.

## Where the 371 edges point

| Module                | cli | mcp | hooks | openclaw |
| --------------------- | --- | --- | ----- | -------- |
| `core/install`        | 98  | 13  | 3     | 0        |
| `core/rules`          | 32  | 37  | 10    | 0        |
| `core/brain/policy`   | 16  | 19  | 9     | 0        |
| `core/pulse`          | 4   | 18  | 11    | 0        |
| `core/upkeep`         | 16  | 9   | 1     | 0        |
| `core/decision-model` | 10  | 10  | 5     | 0        |
| `core/brain/secrets`  | 4   | 5   | 0     | 1        |
| `core/claims`         | 6   | 3   | 0     | 1        |
| `core/view`           | 5   | 1   | 2     | 0        |
| `core/dream`          | 1   | 3   | 2     | 0        |
| `core/brain/sessions` | 3   | 1   | 1     | 0        |
| `core/serving`        | 0   | 4   | 1     | 0        |
| `core/topics`         | 1   | 0   | 2     | 0        |
| `core/search`         | 0   | 1   | 1     | 0        |
| `core/board`          | 1   | 0   | 0     | 0        |

By what the door offers: 69 edges take only names the door exports, 240 take names that the door gives only as members of a group it loads on demand, 56 take at least one name the door lacks, and 6 take a whole file as a namespace.

## Decision 1. What the loads are compared with

The room comes from the forwarding files that `import-path-rewrite` takes out of the routes. On the merged base they are gone already, and a comparison with that base would allow almost nothing. So the measure is the tree before the rewrite.

1. **The numbers.** `import-path-rewrite` saves the loads of its base and writes `loads-before.json` into this folder: for each load point the number of files it loaded. It lowers no pin.
2. **The ceiling.** After this change no load point loads more files than its number. A load point that did not exist then has no room: it may not grow against the merged base.
3. **The names of what is gained.** Against the merged base the sets are compared as rule D6 asks. The `index.ts` of a door is admitted there. Every other file a point gains, such as `open.ts`, is listed in `accepted-loads.json` for that point, exactly. The file may name only files a door loads when it is imported. An inner file is not accepted.

The ceiling is a number and the gain is a set. Together they say: a point may exchange forwarding files for door files, and for nothing else.

**What a route counts.** The number is an upper bound: every branch of the code of the caller counts, and a call of an opener or of a loader of a door is followed into the files of the groups that the caller names. The real program loads at most that many, and tests that trace a real command, tool or hook hold the real number.

**Routes.** A door taken by `await import` in a handler adds nothing to the load point of the command, but the command loads it all the same. So a command, a tool and a hook have a route: the files loaded at its start, its own file, and the doors its file opens on demand. For the command line the start is `main.ts`, `dispatch.ts` and, for a command of the brain, `brain.ts`. A route has a number of the same moment in `loads-before.json`, and the same ceiling. `boundaries:measure -- --compare` learns to hold a tree to such a file.

A file that other work adds to a route between the rewrite and this change takes room away. That is right: the user sees the sum.

## Decision 2. How many edges fit

The model counts static load sets of whole routes with the real files behind each door.

|                                                         | Edges that fit | cli      | mcp       | hooks    | openclaw |
| ------------------------------------------------------- | -------------- | -------- | --------- | -------- | -------- |
| Against the merged base after the rewrite               | 38 to 44       | 10 to 12 | 23 to 26  | 5 to 6   | 0        |
| Against the tree before the rewrite, as Decision 1 says | 131 to 178     | 43 to 51 | 70 to 105 | 18 to 21 | 0 to 1   |

The lower number leaves out every edge that takes a constant or an error class the door does not export today. The higher one assumes that such a name can be had from a group after an `await`, or from a file the routes load anyway.

These edges stay in both numbers:

- `src/mcp/tool-error-codes.ts`, which builds its table of error classes when it is loaded and compares without waiting, and `src/mcp/search-tools.ts`, which derives a schema at load.
- The forecast also counted the four edges of the shims `drain.ts`, `http.ts`, `stdio.ts` and `token-source.ts` of `src/mcp` here. They ended with their shims in `forwarder-removal`.

**Neither number is a strict bound.** A group can load more inner files than the one it replaces, which the model does not see and which lowers the result. Files that leave a route because an inner file is no longer loaded raise it. The route numbers of the real program decide.

**A door is not always two files.** With their static imports, `index.ts` and `open.ts` load 2 files for eight of the fifteen modules, 3 for the board and the topics, 4 for search, 9 for serving, 73 for policy, 216 for secrets and 304 for the sessions. A caller of the last three fits only where the route holds nearly all of these files already.

## Decision 3. Three ways to take a name

| The name is                                                                 | The caller                                                                    |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A type                                                                      | imports it from the door as a type. This loads nothing, so it always fits     |
| An operation                                                                | opens the module where its handler is already asynchronous and uses the group |
| A constant, an error class or a pure function used before the first `await` | takes it from the door as a plain export                                      |

A plain export makes the door load the file that declares it, on every route that has the door. So it is added only when that file is loaded on all these routes already, or when the declaration can stand in a file that is. If neither holds, the name goes to a group, and a caller that cannot wait keeps its edge.

No synchronous function becomes asynchronous when a caller outside this package can see it. Nearly all commands are asynchronous already (M: 173 of the 180 exported command functions under `src/cli/brain/verbs`).

## Decision 4. The order of the work

By module: rules, policy, decision model, pulse, then the rest, and `core/install` last, since 98 of its 114 edges are in commands with little room. Each slice adds the names, moves the callers, compares the numbers and the sets, and runs the tests of that module. A slice that passes a ceiling drops the caller that causes it, not the comparison.

Two callers can want the same room on one route. The one that ends more edges gets it.

## Decision 5. Rules that travel with an inner import

An inner function can rest on a check that its caller makes today. So for each operation moved behind a door the review asks: which reach, trust, lane and privacy does the caller pass, and does the group keep the same input? A group that would fill one of them with a default is not used; the name stays where it is until the group asks for it. Refusals keep their code and text, and no error is caught to make a caller fit.

## Decision 6. The reason of what stays

Each recorded inner edge of a caller gets a line in `boundaries/callers/reasons.jsonl`: the caller file, the inner file, one reason, and for the first reason the route that would pass its ceiling and the basis of that figure.

| Reason      | Ends when                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| `room`      | The route has room, or loads the door for another caller                                                                |
| `at-load`   | The name is no longer needed while the file is loaded, and the file is not imported only for what it does when it loads |
| `sync`      | Every use of the name stands in an asynchronous function, or inside one                                                 |
| `condition` | The group asks for the reach, trust, lane or privacy the caller passes                                                  |
| `shim`      | The shim goes                                                                                                           |

**The basis of `room`.** `measured`: the edge was turned to the door in this tree, the route was counted and passed its number. `computed`: the files the door loads and the caller does not load on its own way were counted, without turning the edge. The count of a route takes all its branches together. So a route that opens the door in another branch can show room for an edge marked `computed`, while a run that does not take that branch would load the files of the door for this edge alone. The tests that trace a started command hold such runs.

**What the trial of the edges showed.** The 411 edges marked `computed` and the 21 marked `measured` were turned one at a time against the numbers of the merged base. By the count of all branches 346 and 9 passed the number of their route; 65 and 12 did not, because their route opens the door somewhere else. Where the door is open on the way the caller itself runs, the edge was turned: 30 edges, most of them in the commands that run the diagnosis. The others stay. Most of them are needed while the file is loaded or where the code cannot wait; for the rest the code shows the door open only in a branch the run may not take. That was read, not traced. Of the 12 marked `measured` that did not pass, 11 now say `computed`, and the settings of the decision model in the skill tools say `sync`: `skillsDecisionConfig` is a synchronous function. The lock budget of the pulse board, which the session start blocks take, moved after the trial: the group `board` offers it, whose files the block of a session loads anyway.

**`sync` and `at-load` are read from the code.** A place is `at-load` when it runs while the file is loaded: outside every function, in a static member of a class, in a function called where it is written. A place is `sync` when it stands in a function and no asynchronous function encloses it. A synchronous callback inside an asynchronous function is neither: the group can be awaited before it. Where the caller of a synchronous function can wait and is the only one, or one of few, it takes the value from the group and hands it over, and the edge ends. `sync` is for the rest: the function is called from many places, or from a place that cannot wait, and turning it into an asynchronous one would add a wait between a check and what it guards.

The gate holds the file to its form. A line whose edge is gone, an `at-load` or `sync` whose caller uses the name in no such place, and a `room` whose route is no file of the tree, is stale, and the update removes it. The report counts the edges per reason and those without one. An edge without a reason does not fail the gate: a later declaration records such edges, and its author adds the lines.

This is a file and not a table in a pull request, because the check at the end of the whole work has to read why an exception exists.

## Decision 7. What stays open

The ends of the remaining edges are known, and none is part of this change:

1. The files a command starts with come to hold a door for another reason. The routes of the commands lack the doors of `core/pulse` and `core/view` most often.
2. A row lets a caller take the name from a lower module.

No route is allowed to load more than before to end an edge.

## Not taken

- **The three imports from `cli` to `mcp`.** They are imports between entry units (Y2). They need the assembly of the server to live in a module below both, which changes where the server is built.
- **Doors for the ten rows without a change.** They are judged when the whole work is checked at its end.
- **One door for all callers.** A file that forwards every module would load all of them, and D3 lets a door export its own module only.

## Risks

- Moving an error class to another file breaks `instanceof` if two copies are loaded. A class is moved, never copied, and the test takes it through the door and through the thrower.
- A mock in a test that replaces an inner file no longer reaches the caller. Such a test then replaces the door, and it still proves the same behaviour.
- `loads-before.json` holds the loads of the parent of the rewrite commit. After a squash merge that parent is not on the main branch. The numbers are then checked against the commit the pull request names, for as long as it can be fetched; after that the committed file is the only record.
