/**
 * `--config` decides the brain a command reads and writes (change
 * `given-config-path`): the brain the process environment names keeps every
 * byte and lends none to the answer.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import {
  anyFileHolding,
  brainEntries,
  makeTwoBrains,
  yesterday,
  type TwoBrains,
} from "../helpers/two-brains.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let brains: TwoBrains | null = null;

afterEach(() => {
  brains?.cleanup();
  brains = null;
});

/** Run one command on the given brain, prove the other one took no part, and answer what it printed. */
async function onGiven(b: TwoBrains, args: ReadonlyArray<string>): Promise<string> {
  const before = brainEntries(b.other);
  const run = await runCli([...args, "--config", b.given.configPath], {
    env: { OPEN_SECOND_BRAIN_CONFIG: b.other.configPath },
  });
  expect({ args, stderr: run.stderr, code: run.returncode }).toMatchObject({ code: 0 });
  expect(brainEntries(b.other)).toEqual(before);
  expect(run.stdout).not.toContain(b.other.text);
  expect(anyFileHolding(b.given, b.other.text)).toEqual([]);
  return run.stdout;
}

describe("a command given a configuration", () => {
  test("answers claims from that brain", async () => {
    const b = (brains = makeTwoBrains());
    expect(await onGiven(b, ["brain", "claims"])).toContain(b.given.text);
    await onGiven(b, ["brain", "claims", "--rebuild"]);
  });

  test("records and opens a decision in that brain", async () => {
    const b = (brains = makeTwoBrains());
    await onGiven(b, [
      ...["brain", "decision", "record", "--title", "Kept here", "--chosen", "this"],
      ...["--review-date", "2027-01-01"],
    ]);
    await onGiven(b, [
      ...["brain", "decision", "open", "--title", "Open here", "--question", "which"],
      ...["--option", "one", "--option", "two"],
    ]);
    expect(await onGiven(b, ["brain", "decision", "list"])).toContain("kept-here");
    expect(await onGiven(b, ["brain", "decision", "history"])).not.toContain("no decision-change");
  });

  test("retires a rule of that brain, its receipt included", async () => {
    const b = (brains = makeTwoBrains({ day: yesterday() }));
    await onGiven(b, ["dream", "run"]);
    const rule = "Brain/preferences/pref-topic-given.md";
    await onGiven(b, ["brain", "lifecycle", "tombstone", rule, "--reason", "replaced"]);
    expect(await onGiven(b, ["brain", "decision", "history"])).toContain(
      `${rule}: status:unconfirmed -> status:tombstoned (tombstone)`,
    );
  });

  test("indexes and searches that brain, its records of use included", async () => {
    const b = (brains = makeTwoBrains());
    await onGiven(b, ["search", "index"]);
    expect(await onGiven(b, ["search", "query", "rule"])).toContain("given");
  });

  test("the last of two configurations decides", async () => {
    const b = (brains = makeTwoBrains());
    const claims = await onGiven(b, ["brain", "claims", "--config", b.other.configPath]);
    expect(claims).toContain(b.given.text);
  });

  test("a value that follows `--` names no configuration", async () => {
    const b = (brains = makeTwoBrains());
    const before = brainEntries(b.given);
    const run = await runCli(["brain", "note", "--", `--config=${b.given.configPath}`], {
      env: { OPEN_SECOND_BRAIN_CONFIG: b.other.configPath },
    });
    expect(run.returncode).toBe(0);
    expect(brainEntries(b.given)).toEqual(before);
  });
});
