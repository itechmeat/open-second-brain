/**
 * What a blank value does where it has a meaning (change
 * boundaries-by-name, D1; spec blank-flag-values, "Blanks with a meaning
 * stay"). Each flag marked `blank` where a command declares it is shown
 * here, or in the present tests of `search query --agent-scope`
 * (`agent-scope-flags.test.ts`) and `brain writes revert --device`
 * (`brain-writes.test.ts`): a mark without an effect is not kept.
 * `blank-flag-values.test.ts` holds the closed list of the marks.
 */

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/paths/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli, type RunResult } from "../helpers/run-cli.ts";
import { dayFromToday } from "../core/board/fixtures/actions.ts";
import { card, topic, treeState, writeSource } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
});

describe("the board", () => {
  function setup(prefix: string): StoreEnv {
    const env = makeStoreEnv(prefix);
    cleanups.push(() => env.cleanup());
    writeSource(env.vault);
    return env;
  }

  const board = (env: StoreEnv, args: string[]): Promise<RunResult> =>
    runCli(["brain", "board", ...args], {
      cwd: env.parent,
      env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath },
    });

  /** The fields of a card as the board's export prints them; a child is seen by its parent's mark. */
  async function held(
    env: StoreEnv,
    identity: string,
    parent: string,
  ): Promise<Record<string, unknown>> {
    const { stdout } = await board(env, ["export", "--format", "json"]);
    const { items } = JSON.parse(
      stdout.slice(stdout.indexOf("{"), stdout.lastIndexOf("}") + 1),
    ) as { items: Array<Record<string, unknown> & { marks: string[] }> };
    const item = items.find((entry) => entry["identity"] === identity)!;
    const { project, due, topic: of, waitingFor } = item;
    const above = items.find((entry) => entry["identity"] === parent)!;
    const child = above.marks.includes("open-children") ? parent : null;
    return { project, due, topic: of, waitingFor, parent: child };
  }

  test("a blank value of each marked flag empties that field of an entry that has it, and no other", async () => {
    const env = setup("o2b-blank-board-");
    const parent = card(env.vault, "Move house");
    const id = card(env.vault, "Pay the bill", { column: "waiting", waiting_for: "a call" });
    const fields = [
      ["project", "project", "app"],
      ["due", "due", dayFromToday(3)],
      ["topic", "topic", topic("Household", "personal")],
      ["parent", "parent", parent],
      ["waiting-for", "waitingFor", "the reply"],
    ] as const;
    const values = (): Promise<Record<string, unknown>> => held(env, id, parent);
    const set = await board(env, [
      "edit",
      id,
      ...fields.flatMap(([flag, , value]) => [`--${flag}`, value]),
    ]);
    expect({ code: set.returncode, stderr: set.stderr }).toEqual({ code: 0, stderr: "" });
    const full = await values();
    expect(Object.entries(full).filter(([, value]) => value === null)).toEqual([]);

    const expected = { ...full };
    for (const [at, [flag, field]] of fields.entries()) {
      const blank = at % 2 === 0 ? "" : "  ";
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      const res = await board(env, ["edit", id, `--${flag}`, blank]);
      expect({ flag, code: res.returncode, stderr: res.stderr }).toEqual({
        flag,
        code: 0,
        stderr: "",
      });
      expected[field] = null;
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      expect(await values()).toEqual(expected);
    }
  });

  test("a capture and an added card with a blank project belong to none", async () => {
    const env = setup("o2b-blank-capture-");
    const captures = [
      ["capture", "--kind", "next-step", "--title", "Call the bank", "--quote", "call the bank"],
      ["add", "Buy envelopes"],
    ];
    for (const args of captures) {
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      const res = await board(env, [...args, "--session", "s-1", "--project", "", "--json"]);
      expect({ args, code: res.returncode, stderr: res.stderr }).toEqual({
        args,
        code: 0,
        stderr: "",
      });
      const { results } = JSON.parse(res.stdout) as { results: Array<Record<string, unknown>> };
      expect(results).toEqual([expect.objectContaining({ result: "created", project: null })]);
    }
  });

  test("a move and a capture have no use for a blank field: each is refused and nothing is written", async () => {
    const env = setup("o2b-blank-move-");
    const id = card(env.vault, "Pay the bill", { column: "waiting", waiting_for: "the reply" });
    const before = treeState(env.storeRoot);
    const item = ["--title", "Call the bank", "--quote", "call the bank"];
    for (const [flag, args] of [
      ["waiting-for", ["move", id, "--column", "waiting"]],
      ["waiting-for", ["capture", "--kind", "waiting", ...item]],
      ["due", ["capture", "--kind", "next-step", ...item]],
      ["due", ["add", "Buy envelopes"]],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      const res = await board(env, [...args, `--${flag}`, ""]);
      expect({ args, code: res.returncode, stderr: res.stderr }).toEqual({
        args,
        code: 2,
        stderr: `error: --${flag} was given without a value; give it one or leave the flag out\n`,
      });
    }
    expect(treeState(env.storeRoot)).toEqual(before);
  });
});

describe("a vault", () => {
  function setup(): { vault: string; run: (args: string[]) => Promise<RunResult> } {
    const root = mkdtempSync(join(tmpdir(), "o2b-blank-vault-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const vault = join(root, "vault");
    mkdirSync(join(vault, "Brain", "log"), { recursive: true });
    const config = join(root, "config.yaml");
    writeFileSync(config, `vault: ${vault}\nagent_name: agent-a\n`);
    return {
      vault,
      run: (args) => runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: config }, cwd: root }),
    };
  }

  test("a blank device lists the writes and the destinations recorded without one", async () => {
    const { vault, run } = setup();
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    for (const [deviceId, target] of [
      ["", "notes/without.md"],
      ["laptop", "notes/laptop.md"],
    ] as const) {
      appendLogEvent(
        vault,
        {
          timestamp,
          eventType: BRAIN_LOG_EVENT_KIND.noteWrite,
          agent: "agent-a",
          body: {
            write_id: `nw_20260304010000_${target}`,
            op: "update",
            target,
            hash_before: "a".repeat(64),
            hash_after: "b".repeat(64),
            bytes_before: "10",
            bytes_after: "20",
            agent: "agent-a",
          },
        },
        { deviceId },
      );
    }
    const targets = async (args: string[], list: string): Promise<string[]> => {
      const res = await run(["brain", "writes", ...args, "--json"]);
      expect({ args, code: res.returncode, stderr: res.stderr }).toEqual({
        args,
        code: 0,
        stderr: "",
      });
      const rows = (JSON.parse(res.stdout) as Record<string, Array<{ target: string }>>)[list]!;
      return rows.map((row) => row.target).toSorted();
    };
    for (const [words, list] of [
      [[], "writes"],
      [["list"], "writes"],
      [["destinations"], "destinations"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
      const all = await targets([...words], list);
      expect(all).toHaveLength(2);
      // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
      const without = await targets([...words, "--device", ""], list);
      expect(without).toEqual(all.filter((target) => target.includes("without")));
    }
  });

  test("a blank agent scope filters nothing in expand, plan and sgrep, where a named one does", async () => {
    const { vault, run } = setup();
    const page = "notes/of-another.md";
    mkdirSync(join(vault, "notes"));
    writeFileSync(
      join(vault, page),
      "---\nowner: agent-b\n---\n\n# Lattice widgets\n\nlattice widgets\n",
    );
    expect((await run(["search", "index"])).returncode).toBe(0);
    const found = await run(["search", "query", "lattice widgets", "--json"]);
    const [hit] = (JSON.parse(found.stdout) as { results: Array<{ chunk_id: number }> }).results;
    const chunk = String(hit!.chunk_id);
    for (const command of [
      ["search", "expand", "--chunk", chunk, "--json"],
      ["search", "plan", "lattice widgets", "--json"],
      ["brain", "sgrep", "lattice widgets", "--json"],
    ]) {
      const shows = async (scope: string[]): Promise<boolean> => {
        const { stdout } = await run([...command, ...scope]);
        return stdout.includes("of-another.md");
      };
      expect({
        command,
        // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
        none: await shows([]),
        // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
        blank: await shows(["--agent-scope", ""]),
        // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
        named: await shows(["--agent-scope", "agent-a"]),
      }).toEqual({ command, none: true, blank: true, named: false });
    }
  });
});
