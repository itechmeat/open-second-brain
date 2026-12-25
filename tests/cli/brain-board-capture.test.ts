/**
 * `o2b brain board capture` and `add` (task-board WP9 9.1b; design D9.2,
 * D6.6, D27.5, L2, L3; lead brief of WP9, points 1 and 6): a capture and a
 * person's card through the CLI with `--json`, the project of the working
 * directory, the refusals before anything is read, and the flags of a
 * capture held to the subcommands that read them (usage errors, exit 2,
 * decided from argv).
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";

import { BOARD_NEEDS_PRIVATE } from "../../src/core/board/constants.ts";
import * as boardRead from "../../src/core/board/read.ts";
import * as resolver from "../../src/core/board/project-resolver.ts";
import * as gitReader from "../../src/core/project-history/git/reader.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli, type RunResult } from "../helpers/run-cli.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { dayFromToday } from "../core/board/fixtures/actions.ts";
import { card, treeState, writeSource } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}): StoreEnv {
  env?.cleanup();
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  return env;
}

/** `o2b brain board <args>` run from `cwd` (the store env's own folder by default). */
function board(e: StoreEnv, args: string[], cwd: string = e.parent): Promise<RunResult> {
  return runCli(["brain", "board", ...args], {
    cwd,
    env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath },
  });
}

async function json(e: StoreEnv, args: string[], cwd?: string): Promise<Record<string, unknown>> {
  const res = await board(e, [...args, "--json"], cwd);
  expect({ code: res.returncode, stderr: res.stderr }).toEqual({ code: 0, stderr: "" });
  return JSON.parse(res.stdout) as Record<string, unknown>;
}

type Item = { identity: string; column: string };
const itemsOf = (answer: Record<string, unknown>): Item[] => answer["items"] as Item[];

/** Exit 2 naming the flag, and nothing written. */
async function expectUsage(e: StoreEnv, cases: ReadonlyArray<readonly [string, string[]]>) {
  const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
  for (const [flag, args] of cases) {
    // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
    const res = await board(e, args);
    expect({ args, code: res.returncode, names: res.stderr.includes(`--${flag} `) }).toEqual({
      args,
      code: 2,
      names: true,
    });
  }
  expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
}

describe("capture and add (WP9 9.1b; design D9.2)", () => {
  test("capture and add run with --json; add creates a To do card with human authority", async () => {
    const e = setup("o2b-cli-board-capture-");
    const captured = await json(e, [
      "capture",
      "--kind",
      "promise",
      "--title",
      "Send the summary",
      "--quote",
      "I will send the summary",
      "--session",
      "s-1",
    ]);
    const added = await json(e, ["add", "Renew the passport", "--due", dayFromToday(5)]);
    const [promise] = captured["results"] as Array<Record<string, unknown>>;
    const [manual] = added["results"] as Array<Record<string, unknown>>;
    expect([promise!["result"], promise!["state"], manual!["result"], manual!["state"]]).toEqual([
      "created",
      "todo",
      "created",
      "todo",
    ]);
    const shown = await json(e, ["show"]);
    const shownCard = itemsOf(shown).find((i) => i.identity === manual!["identity"]);
    expect(shownCard?.column).toBe("todo");
    const why = await json(e, ["why", String(manual!["identity"])]);
    expect(JSON.stringify(why)).toContain('"authority":"human"');
  });

  test("a capture in a subfolder of the unlinked repository app gets app; on a store opened with shared only, needs-private and nothing written", async () => {
    const e = setup("o2b-cli-board-capture-project-");
    const sb = (sandbox = gitSandbox("o2b-cli-board-capture-project-"));
    sb.repo("app");
    const sub = sb.path("app/src", true);
    const answer = await json(
      e,
      ["capture", "--kind", "next-step", "--title", "Fix the parser", "--quote", "fix the parser"],
      sub,
    );
    const [result] = answer["results"] as Array<Record<string, unknown>>;
    expect([result!["project"], result!["projectVia"]]).toEqual(["app", "repository"]);
    const shared = setup("o2b-cli-board-capture-shared-", { partitions: ["shared"] });
    const before = treeState(shared.storeRoot);
    const res = await board(
      shared,
      ["capture", "--kind", "next-step", "--title", "Fix the parser", "--quote", "fix the parser"],
      sub,
    );
    expect({ code: res.returncode, says: res.stderr.includes(BOARD_NEEDS_PRIVATE) }).toEqual({
      code: 1,
      says: true,
    });
    expect(treeState(shared.storeRoot)).toEqual(before);
  });

  test("below local reach, capture and add answer local-only before the store or the directory is read", async () => {
    const e = setup("o2b-cli-board-capture-local-");
    const before = treeState(e.storeRoot);
    const spies = [
      spyOn(boardRead, "lookAtConfiguredBoardStore"),
      spyOn(resolver, "resolveBoardProject"),
      spyOn(gitReader, "readGitRepositoryLayout"),
    ];
    try {
      for (const args of [
        ["capture", "--kind", "next-step", "--title", "Fix it", "--quote", "fix it now"],
        ["add", "Fix it"],
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
        const res = await withPrivateWithheld(true, () => board(e, args));
        expect({
          args,
          code: res.returncode,
          local: res.stderr.includes("local reach only"),
        }).toEqual({ args, code: 1, local: true });
      }
      expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("a flag of capture or add given to another subcommand, and another subcommand's flag given to them, is a usage error", async () => {
    const e = setup("o2b-cli-board-capture-flags-");
    const id = card(e.vault, "Pay the bill");
    const capture = [
      "capture",
      "--kind",
      "next-step",
      "--title",
      "Fix it",
      "--quote",
      "fix it now",
    ];
    await expectUsage(e, [
      ["kind", ["show", "--kind", "next-step"]],
      ["quote", ["move", id, "--column", "doing", "--quote", "fix it"]],
      ["ref", ["add", "Pay", "--ref", "pledge:rent"]],
      ["discovered-from", ["add", "Pay", "--discovered-from", id]],
      ["kind", ["add", "Pay", "--kind", "request"]],
      ["title", ["add", "Pay", "--title", "Pay twice"]],
      ["waiting-for", ["add", "Pay", "--waiting-for", "the reply"]],
      ["column", [...capture, "--column", "todo"]],
      ["relay", [...capture, "--relay", "yes"]],
      ["evidence", [...capture, "--evidence", "tests pass"]],
      ["topic", [...capture, "--topic", "money"]],
    ]);
  });
});

describe("no turns from the caller (lead ruling 11 on the review of the WP8 fixes)", () => {
  test("capture knows no --turns, --transcript or --turn flag: refused as an unknown flag (exit 1, the parser's own answer), nothing written", async () => {
    const e = setup("o2b-cli-board-capture-turns-");
    const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
    for (const flag of ["--turns", "--transcript", "--turn"]) {
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      const res = await board(e, [
        "capture",
        "--kind",
        "next-step",
        "--title",
        "Ship the beta",
        "--quote",
        "ship the beta",
        flag,
        "0",
      ]);
      expect({ flag, code: res.returncode, stderr: res.stderr.trim() }).toEqual({
        flag,
        code: 1,
        stderr: `error: unknown flag: ${flag}`,
      });
    }
    expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
  });
});

describe("the review of WP9 through the command (lead rulings 7 and 9)", () => {
  test("capture without --kind or without --title is a usage error decided from argv (exit 2), nothing written", async () => {
    const e = setup("o2b-cli-board-capture-no-kind-");
    const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
    for (const args of [
      ["capture", "--title", "Ship the beta", "--quote", "ship the beta"],
      ["capture", "--kind", "next-step", "--quote", "ship the beta"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      const res = await board(e, args);
      expect({ code: res.returncode, named: res.stderr.includes("--kind and --title") }).toEqual({
        code: 2,
        named: true,
      });
    }
    expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
  });

  test("a capture whose item is refused exits 1 naming the field: a waiting flag on a next step; nothing written; a created item exits 0", async () => {
    const e = setup("o2b-cli-board-capture-refused-");
    const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
    const cases: ReadonlyArray<readonly [string, string[]]> = [
      [
        "waiting_for",
        [
          "capture",
          "--kind",
          "next-step",
          "--title",
          "Ship",
          "--quote",
          "ship it",
          "--waiting-for",
          "ops",
        ],
      ],
      [
        "waiting_on",
        [
          "capture",
          "--kind",
          "next-step",
          "--title",
          "Ship",
          "--quote",
          "ship it",
          "--waiting-on",
          "other",
        ],
      ],
    ];
    for (const [field, args] of cases) {
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      const res = await board(e, args);
      expect({ field, code: res.returncode, named: res.stderr.includes(field) }).toEqual({
        field,
        code: 1,
        named: true,
      });
    }
    expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
    // An item that is created exits 0.
    const created = await board(e, [
      "capture",
      "--kind",
      "next-step",
      "--title",
      "Ship",
      "--quote",
      "ship it",
    ]);
    expect(created.returncode).toBe(0);
  });

  test.each(["", "  "])(
    "--project %j in a subfolder of a repository: a card with no project",
    async (blank) => {
      const e = setup("o2b-cli-board-capture-no-project-");
      const sb = (sandbox = gitSandbox("o2b-cli-board-capture-no-project-"));
      sb.repo("app");
      const sub = sb.path("app/src", true);
      const answer = await json(
        e,
        [
          "capture",
          "--kind",
          "next-step",
          "--title",
          "Fix the parser",
          "--quote",
          "fix the parser",
          "--project",
          blank,
        ],
        sub,
      );
      const [result] = answer["results"] as Array<Record<string, unknown>>;
      expect([result!["result"], result!["project"], result!["projectVia"]]).toEqual([
        "created",
        null,
        null,
      ]);
    },
  );
});
