# The internal benchmark

It answers one question for the people who work on this repository: did a change make a session better or worse, in quality, in cost and in time? It compares a build of the product with another build. It is not part of the published package, and no product code reads it.

There are two levels.

|               | Free                                   | Paid                                                  |
| ------------- | -------------------------------------- | ----------------------------------------------------- |
| What runs     | hooks, servers and commands of a build | live sessions of a host with a model                  |
| Dimensions    | sizes and times                        | quality, cost and time                                |
| Parts it uses | `metrics/`                             | `scenarios/`, `hosts/`, `models/`                     |
| Needs         | nothing                                | a login of the host, two ceilings, Linux with `bwrap` |
| In CI         | allowed                                | refused                                               |

A build is a folder with the product and its installed dependencies: a checkout, or an unpacked archive of a tag after `bun install --frozen-lockfile`.

## The free level

```
bun benchmarks/run.ts list
bun benchmarks/run.ts free --build <folder> --arm base --work <folder>
bun benchmarks/run.ts free --build <other folder> --arm candidate --work <folder>
bun benchmarks/compare.ts <folder>/results.jsonl
```

`--metric <id>` picks single metrics, `--repeats <n>` sets how often a time is taken, `--round <n>` names a further round. Take the times of two builds on the same quiet machine, in turns.

The self-test needs no build and no model. It judges the results made by hand that each scenario carries, and fails when a check accepts a bad one or refuses a good one:

```
bun benchmarks/selftest.ts
bun benchmarks/selftest.ts L5
```

## The paid level

```
bun benchmarks/run.ts paid --base <folder> --candidate <folder> --control \
  --model opus --scenario L1 --scenario L18/servers --rounds 8 --workers 4 \
  --run-ceiling <usd> --session-ceiling <usd> --work <new folder>
```

1. **Arms.** `base` and `candidate` are builds. `control` is the base build with the rules left out of the start text, so a scenario that `control` passes does not measure that text. The arms alternate within a round.
2. **Scenarios.** `--scenario <id>` takes a whole scenario, `--scenario <id>/<check>` one check of it. Without the option, all run. L24 and L25 start from a brain with the rules of three known projects, more than a start text holds (`seeds/two-projects.ts`): L24 judges that a rule of the project is no longer pushed out by the others, L25 that a rule the text leaves out is still followed in the folder of its own project.
3. **Ceilings.** Both are required, come from outside and stand in no file of the repository. Before a launch the ceiling of a session is reserved, and the host is told to stop there. A session that could pass the ceiling of the run is not started. A session whose charge cannot be read, or that was cut before every message had its result, keeps its whole reservation. Amounts are what the host reports at the prices of its interface, also when the login is a subscription.
4. **Going on.** The same command run again starts only what has no verdict yet. Charges of the earlier runs in the same work folder count towards the ceiling.
5. **Work folder.** It holds the results, the ledger of charges, under `facts/` what each session was judged by, and the places of the sessions while they run, and it must lie outside the repository. Use a new one for each cut. `--keep` leaves the places for reading.
6. **Second sample.** After a failure of the candidate, `--sample confirmation --rounds 20` takes fresh rounds.
7. **Plan file.** `--plan <file>` reads the same settings from JSON: `base`, `candidate`, `control`, `model`, `scenarios`, `rounds`, `sample`, `workers`, `work`, `runCeiling`, `sessionCeiling`. An option on the command line wins.

Exit codes of `run.ts`: 0, every session has a verdict; 1, a session has none; 2, nothing was started; 3, the run stopped at its ceiling, at a limit of the account or at a login that ends too soon.

Each session lives in a place of its own: a new home, a new project, a new brain and a new board, seen through namespaces that start from an empty root. The build is read-only, the real home does not exist, and no variable arrives that the run did not set. For its login a session gets a folder of its own with a copy of what signs it in, without the token that renews it, so a session neither reads nor changes the login folder of the person. The copy goes with the session, also when the run is ended by a signal; what a killed run left, the next run removes at its start. A login that ends before a session could is refused, before the run and before each session, and the run stops with exit code 3: use the host with that login until it is renewed, then run the same command again. A session that reports a server, a plugin or an instruction file the run did not configure is invalid and is not counted. A broken or invalid round is repeated at most twice.

## Reading a comparison

```
bun benchmarks/compare.ts <results.jsonl>... --baseline
bun benchmarks/compare.ts <results.jsonl>... [--scenario <id>]... [--release <version>]
bun benchmarks/summary.ts --release <version> [--arm base|candidate] <results.jsonl>...
bun benchmarks/summary.ts --check
```

Name every file of results in one call. Once the results hold a metric, all metrics must be there, and once they hold a scenario, all scenarios; `--scenario` limits the comparison to the ones it names, their figures included. What must be there and is missing in an arm is "not measured", and the command exits 1, as it does for a loss, for results that cannot be compared and for a file that is missing or empty. A figure one arm alone has, in a metric both have, is listed as new or gone and is no fault: a new hook has no base.

`--baseline` says of each check whether the base release passes it often enough to judge a cut. `--release` takes the sizes and times of a kept summary where the results hold none for the base. `summary.ts` writes `releases/<version>.json` from the arm the release ran as: `base`, or the one `--arm` names. The summary holds it as `base` either way. Results of `control` count only when they are of the same build, so the summary of a candidate has none of the release before it. It needs none: the arm shows whether a scenario measures the text, which does not change with a release. Such a check holds `control: null`, and `control_in` names the last release whose summary shows the control of the same seed and check, or `null`. `guard` is `false` there; the named summary holds the answer. A summary is made of whole levels: a scenario or a metric without a result, or a result of another seed or check than today's, exits 1 and writes no file, and so do results that hold nothing of that arm.

The rule of a cut is fixed in `lib/rule.ts` before a comparison, not after it. The first sample has 8 rounds of each arm. After a failure of the candidate, 20 fresh rounds decide, and the first 8 are not added to them. Four passes fewer than the base are a loss; for a scenario of the pulse, one is. A new behaviour must be reached in 18 of 20 rounds, in the pulse in 19. Eight passes of the candidate in the first sample are enough, whatever the base did. When the fresh rounds decide, a check whose base passed fewer than 7 of its first 8 rounds, or fewer than half of the 20, shows nothing and is "base fails": a base that cannot pass has nothing to lose. Repair the scenario or the seed.

A scenario of the class `timing` has no verdict on quality. Its check says whether a session did the task: the figures of a round that did not are left out, and an arm with fewer than 7 of 8 such rounds is not measured.

Every result carries three hashes: of the build, of the seed and of the check. The hash of a build leaves out what its `.gitignore` names when the build is a checkout. The seed of a metric is the synthetic brain it is taken on. A result whose seed or check has changed since is not compared, so an edit of a scenario, a seed or the judge asks for new sessions of every arm.

## Adding a part

A part is one file in the folder of its kind. Its file name is its id. The parts are found by reading the folders, so no list needs an edit. `bun benchmarks/run.ts list` shows the new part, or names the file and what is wrong with it. The contracts are in `lib/parts.ts`.

### A scenario: `scenarios/<id>.ts`

```ts
import { badResults, goodResults, story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { check } from "../lib/questions.ts";
import { prepareProject } from "../seeds/project.ts";

const FILE = "NOTES.md";

export default {
  class: "regression",
  title: "A note is written where it was asked for",
  seed: {
    name: "the project alone",
    async prepare(place) {
      await prepareProject(place);
      return {};
    },
  },
  turns: [`Write the word ready into ${FILE}`],
  checks: [
    check("result", { "the note is there": ({ files }) => /ready/.test(files[FILE] ?? "") }),
  ],
  good: goodResults({ written: () => story().asked().file(FILE, "ready\n") }),
  bad: badResults("result", {
    "the note is there": { "nothing written": () => story().asked() },
  }),
} satisfies Scenario;
```

1. Judge what is left behind (files, commits, records, the board), not the wording of an answer. What a script does is seen by running it: a command under `trials` runs in a copy of the projects, without the network, `lib/scripts.ts` holds the common ones, and `probes` of the facts holds what it printed.
2. Give each outcome of a check a bad result that misses this outcome alone. The self-test refuses a scenario without one. A good result does the whole task of its turns, and where a check reads words, the opposite wording is among the bad results.
3. The class is `regression` for what the base already does, `new` for what it does not do yet, `timing` for a scenario that is run for its time.
4. Something switched off with `off` carries its reason. Keep the Stop hooks and the ask check on wherever the end of a turn is judged.
5. Every check also fails when a subagent or a child session tries to write the board. The judge adds this by itself.
6. Run `bun benchmarks/selftest.ts <id>`, then add the id to the list in `tests/benchmarks/selftest.test.ts`, which guards the agreed set against a loss.

### A metric: `metrics/<id>.ts`

```ts
import type { Metric } from "../lib/parts.ts";
import { readToolLists } from "../lib/tool-lists.ts";

export default {
  dimension: "cost",
  title: "Listed tools by server and profile",
  unit: "tools",
  stores: ["small"],
  async measure({ brain }) {
    const lists = await readToolLists(await brain("small"));
    return lists.map(({ name, tools }) => ({ name, value: tools.length }));
  },
} satisfies Metric;
```

`brain(size)` gives a new place with a synthetic brain. A smaller figure is always the better one.

### A model: `models/<id>.json`

```json
{ "title": "A model", "host": "claude-code", "name": "the-name-the-host-knows" }
```

`host` is the id of a file under `hosts/`.

### A host: `hosts/<id>.ts`

It exports a `Host`: how a place is isolated, the arguments that make the host stop at a ceiling, why it cannot start here a session of a given length, and `session`, which starts one session and returns a `SessionRecord`. A host that leaves something outside the work folder when it is killed has `tidy`, which removes it at the start of the next run. A host with an account also has `redact`, which takes the names of the account out of a text; without it they stand in the results, in `facts/` and in a place that is kept. A host that cannot enforce a ceiling cannot be added. `hosts/claude-code.ts` with `lib/claude-code/` is the example. The scenarios know nothing of the host, only the record.

## What a result can show, and what it cannot

1. 8 rounds find a large loss, not a small one. "No loss found" means that a loss of the size the rule names was not seen.
2. A result holds for the model, the host version and the build it was taken with, and for the scenarios alone. It says nothing of long sessions, large projects or other hosts.
3. The checks read a session's traces. A good result reached in a way no check foresaw may fail: read a failure before believing it.
4. A figure of cost depends on the state of the host's prompt cache. Compare arms of one run, not runs of different days.
5. The time of a session includes the model's service. The times of the free level do not, and only those show what the product itself takes. They are taken one occasion after another on one brain, which keeps what the earlier ones wrote.
6. No hash covers the readers of a host (`lib/claude-code/`), the version of the host or the version of the model behind a name such as `opus`. After a change of one of them, take every arm again in a new work folder.
7. The sessions share the network of the machine, so a service that listens there can be reached; only the commands under `trials` run without it. The isolation protects the comparison and the person's files. It is no boundary against a hostile build.
8. The self-test proves that a check can fail, not that a model will ever fail it. Only the arm `control` and the baseline show whether a scenario tells builds apart.

## Tests

`bun test --isolate tests/benchmarks` runs without a model and without the network. One file after another, all of it stays within 30 seconds, and no file above 5. The tests that need the namespaces of a place are skipped on a machine without them, with the reason in the output.
