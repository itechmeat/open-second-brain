/**
 * `o2b store clock restore` as a person runs it: the damaged clock that
 * refuses a write, the command the refusal names, its refusals under
 * `--json`, and its usage errors.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { line } from "../contract/store-door/fixtures.ts";

// Every test here runs the CLI, most of them several times.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const AHEAD = Date.UTC(2126, 0, 15, 12, 0, 0);
const SHARD = "events/dev-a/2126-01.jsonl";

let parent: string;
let root: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-store-clock-"));
  root = join(parent, "store");
});
afterEach(() => rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

function env(): Record<string, string> {
  return {
    [STORE_ROOT_ENV]: root,
    HOME: join(parent, "home"),
    XDG_STATE_HOME: join(parent, "state"),
    LOCALAPPDATA: join(parent, "state"),
    OPEN_SECOND_BRAIN_CONFIG: join(parent, "config.yaml"),
    O2B_DEVICE_ID: "dev-a",
  };
}

const cli = (args: ReadonlyArray<string>, extra: Record<string, string> = {}) =>
  runCli(["store", ...args], { env: { ...env(), ...extra }, stdin: "" });

function put(rel: string, text: string): void {
  const path = join(root, "shared", ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Create the store and damage this device's saved clock; returns the clock's path. */
async function damagedStore(): Promise<string> {
  const init = await cli(["init", "--json"]);
  expect(init.returncode).toBe(0);
  return damageClock();
}

/** Damage the saved clock of dev-a in the store there is; returns its path. */
function damageClock(): string {
  const { store_id: id } = JSON.parse(readFileSync(join(root, "shared", "store.json"), "utf8"));
  const clock = join(parent, "state", "open-second-brain", "stores", id, "clock", "dev-a.json");
  mkdirSync(dirname(clock), { recursive: true });
  writeFileSync(clock, "half a clo");
  return clock;
}

describe("a read command over a damaged clock", () => {
  const run = (args: ReadonlyArray<string>, extra: Record<string, string> = {}) =>
    runCli(args, { env: { ...env(), ...extra }, stdin: "" });

  test("answers, and says once on stderr what is damaged and the way out", async () => {
    const clock = await damagedStore();
    put(SHARD.replace("events", "settings"), line({ device: "dev-a", physical: AHEAD, id: 1 }));
    for (const args of [
      ["dream", "owner"],
      ["dream", "status"],
      ["view", "writer"],
    ]) {
      const r = await run(args);
      expect({ args, code: r.returncode }).toEqual({ args, code: 0 });
      expect(r.stdout).not.toBe("");
      expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
      expect(r.stderr).toContain("o2b store clock restore");
    }
    expect(readFileSync(clock, "utf8")).toBe("half a clo");
  });

  test("the owner status names the damaged clock as what holds a hand-over back", async () => {
    expect((await cli(["init", "--json"])).returncode).toBe(0);
    const peer = {
      O2B_DEVICE_ID: "dev-b",
      XDG_STATE_HOME: join(parent, "state-b"),
      LOCALAPPDATA: join(parent, "state-b"),
    };
    expect((await run(["dream", "owner", "--here", "--agent", "one"])).returncode).toBe(0);
    expect((await run(["dream", "owner", "--here", "--agent", "two"], peer)).returncode).toBe(0);
    const clock = damageClock();
    const r = await run(["dream", "owner", "--json"]);
    expect(r.returncode).toBe(0);
    const status = JSON.parse(r.stdout);
    expect(status.released_to).toBeNull();
    expect(status.pending).toMatchObject({ device: "dev-b" });
    expect(status.release_blocked).toContain("o2b store clock restore");
    expect(status.release_blocked).not.toContain(parent);
    expect(readFileSync(clock, "utf8")).toBe("half a clo");
  });
});

describe("store clock restore", () => {
  test("sets a damaged clock past the newest record, keeps the old file, and then leaves it alone", async () => {
    const clock = await damagedStore();
    put(SHARD, line({ device: "dev-a", physical: AHEAD, id: 1 }));
    const first = await cli(["clock", "restore", "--json"]);
    expect(first.returncode).toBe(0);
    const answer = JSON.parse(first.stdout);
    expect(answer).toMatchObject({
      ok: true,
      status: "restored",
      path: clock,
      clock: `${AHEAD}.0`,
      uncounted: [],
    });
    expect(answer.limits).toContain("a partition this machine does not hold");
    expect(readFileSync(answer.kept, "utf8")).toBe("half a clo");
    expect(JSON.parse(readFileSync(clock, "utf8"))).toEqual({ hlc: `${AHEAD}.0` });

    const second = await cli(["clock", "restore"]);
    expect(second.returncode).toBe(0);
    expect(second.stdout).toContain("nothing was changed");
    expect(JSON.parse(readFileSync(clock, "utf8"))).toEqual({ hlc: `${AHEAD}.0` });
  });

  test("a new process then writes after every record of this device", async () => {
    await damagedStore();
    put(SHARD, line({ device: "dev-a", physical: AHEAD, counter: 7, id: 1 }));
    const note = () => runCli(["brain", "note", "after"], { env: env(), stdin: "" });
    expect((await note()).returncode).not.toBe(0);
    expect((await cli(["clock", "restore"])).returncode).toBe(0);
    expect((await note()).returncode).toBe(0);
    const log = readFileSync(join(root, "shared", "log", "dev-a", "2126-01.jsonl"), "utf8");
    expect(JSON.parse(log.trimEnd()).hlc).toBe(`${AHEAD}.8`);
  });

  test("refuses while a shard does not read whole, and goes on with --force", async () => {
    const clock = await damagedStore();
    const good = line({ device: "dev-a", physical: AHEAD, id: 1 });
    put(SHARD, `${good}not a record\n${good}`);
    const refused = await cli(["clock", "restore", "--json"]);
    expect(refused.returncode).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({ ok: false, reason: "incomplete-store" });
    expect(refused.stderr).toContain(`shared/${SHARD}`);
    expect(readFileSync(clock, "utf8")).toBe("half a clo");

    const forced = await cli(["clock", "restore", "--force"]);
    expect(forced.returncode).toBe(0);
    expect(forced.stdout).toContain("Not counted");
    expect(forced.stdout).toContain(`shared/${SHARD}`);
    expect(forced.stdout).toContain("Not covered");
    expect(JSON.parse(readFileSync(clock, "utf8"))).toEqual({ hlc: `${AHEAD}.0` });
  });

  test("says in text and JSON that the clock was set far ahead of this machine's date", async () => {
    const clock = await damagedStore();
    put(SHARD, line({ device: "dev-a", physical: AHEAD, id: 1 }));
    const text = await cli(["clock", "restore"]);
    expect(text.returncode).toBe(0);
    expect(text.stdout).toMatch(
      /Warning: the clock now stands \d{5} days ahead of this machine's date/,
    );
    writeFileSync(clock, "half a clo");
    const answer = JSON.parse((await cli(["clock", "restore", "--json"])).stdout);
    expect(answer.ahead_ms).toBeGreaterThan(24 * 60 * 60 * 1000);
    expect(answer.warning).toContain("days ahead");
  });

  test("names the records of other devices it left out, with their number and the reason", async () => {
    const clock = await damagedStore();
    const rel = "events/dev-b/2126-01.jsonl";
    const lines = [1, 2].map((id) => line({ device: "dev-b", physical: AHEAD + id, id }));
    put(rel, lines.join(""));
    const text = await cli(["clock", "restore"]);
    expect(text.returncode).toBe(0);
    expect(text.stdout).toContain("Left out, records of other devices:");
    expect(text.stdout).toContain(`shared/${rel}: 2 records are stamped more than a day ahead`);
    expect(text.stdout).toContain("check the date");
    expect(text.stdout).not.toContain("Warning");
    writeFileSync(clock, "half a clo");
    const answer = JSON.parse((await cli(["clock", "restore", "--json"])).stdout);
    expect(answer.left_out).toMatchObject([{ shard: `shared/${rel}`, records: 2 }]);
    expect(answer).toMatchObject({ ahead_ms: 0, unreadable_lines: [] });
    expect(answer).not.toHaveProperty("warning");
  });

  test("says what to do about a clock that cannot be read, and changes nothing", async () => {
    const clock = await damagedStore();
    rmSync(clock);
    mkdirSync(clock);
    const r = await cli(["clock", "restore", "--json"]);
    expect(r.returncode).toBe(1);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: false, reason: "clock-unreadable" });
    expect(r.stderr).toContain("put it aside");
  });

  test.skipIf(CHMOD_CANNOT_DENY)("says that the store itself cannot be read", async () => {
    await damagedStore();
    const identity = join(root, "shared", "store.json");
    chmodSync(identity, 0o000);
    try {
      const r = await cli(["clock", "restore", "--json"]);
      expect(r.returncode).toBe(1);
      expect(JSON.parse(r.stdout)).toMatchObject({ ok: false, reason: "store-unreadable" });
    } finally {
      chmodSync(identity, 0o600);
    }
  });

  test("refuses with no store and with no device id, each with its reason", async () => {
    const none = await cli(["clock", "restore", "--json"]);
    expect(none.returncode).toBe(1);
    expect(JSON.parse(none.stdout)).toMatchObject({ ok: false, reason: "no-store" });
    await damagedStore();
    writeFileSync(join(parent, "bare.yaml"), "");
    const bare = await cli(["clock", "restore", "--json"], {
      OPEN_SECOND_BRAIN_CONFIG: join(parent, "bare.yaml"),
      O2B_DEVICE_ID: "",
    });
    expect(bare.returncode).toBe(1);
    expect(JSON.parse(bare.stdout)).toMatchObject({ ok: false, reason: "no-device" });
  });

  test("a broken command line exits 2 with the usage", async () => {
    for (const args of [["clock"], ["clock", "reset"], ["clock", "restore", "extra"]]) {
      const r = await cli([...args, "--json"]);
      expect(r.returncode).toBe(2);
      expect(r.stderr).toContain("usage: o2b store clock restore");
      expect(JSON.parse(r.stdout)).toMatchObject({ ok: false, reason: "usage" });
    }
  });
});
