/**
 * What `o2b update` does with the entries in the settings file of a host:
 * those an earlier run wrote are brought up to date, whenever the host
 * saved its file, and those the user changed stay until `--force`.
 */
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { treeOf } from "../../helpers/host-install-fixture.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  FULL,
  JSON_HOSTS,
  SINCE,
  THEN,
  WRITER,
  drifted,
  editServers,
  envOf,
  forget,
  install,
  placeIn,
  put,
  read,
  saveLater,
  serversIn,
  setProgram,
  uninstall,
  update,
  usersFile,
  variables,
  verify,
  withHostCommands,
  withoutHostCommands,
  type Place,
} from "./fixtures/host-files.ts";

const mkTemp = tempDirs();
let root = "";
let place: Place;
beforeEach(() => {
  withoutHostCommands();
  root = mkTemp("o2b-hand-edit-");
  place = placeIn(root);
});
afterAll(withHostCommands);

const then = () => envOf(place, THEN);
const since = () => envOf(place, SINCE);
const PROXY = "/home/u/bin/with-proxy";
const KEPT = { status: "error", kind: "user-modified-block" } as const;

describe.each(JSON_HOSTS)("$name", (host) => {
  const { target, servers: path } = host;
  const file = () => join(place.home, ...host.file);
  const servers = () => serversIn(file(), path);
  const edit = (change: Parameters<typeof editServers>[2]) => editServers(file(), path, change);
  const zones = () => [FULL, WRITER].map((name) => variables(servers()[name]!)["VAULT_TIMEZONE"]);

  beforeEach(() => {
    put(file(), usersFile(host));
    install(target, then());
  });

  /** What the record says of the entries: their hash, nothing of them, or it is gone. */
  const RECORDS = ["with a hash", "without a hash", "without a record"] as const;
  const recorded = (as: (typeof RECORDS)[number]) => {
    if (as !== "with a hash")
      forget(place.vault, target, as === "without a hash" ? "hash" : "record");
  };

  test.each(RECORDS)("%s: a file the host saved since is brought up to date", (as) => {
    recorded(as);
    edit((_, all) => (all["fontSize"] = 14));
    expect(update(target, since()).status).toBe("applied");
    expect(zones()).toEqual([SINCE, SINCE]);
    const { other } = servers();
    expect(other).toBeDefined();
    expect(read(file())).toContain('"theme": "dark"');
    expect(read(file())).toContain('"fontSize": 14');
    expect(verify(target, since()).status).toBe("ok");
    const after = treeOf(root);
    expect(update(target, since()).status).toBe("up-to-date");
    expect(treeOf(root)).toEqual(after);
  });

  test.each(RECORDS)("%s: a program of the user stays until --force", (as) => {
    recorded(as);
    const edited = edit((ours) => setProgram(ours[FULL]!, PROXY));
    const kept = update(target, since());
    expect(kept).toMatchObject(KEPT);
    expect(kept.error).toContain(file());
    expect(kept.hint).toContain("--force");
    expect(read(file())).toBe(edited);
    expect(() => install(target, since())).toThrow(file());
    expect(update(target, since(), true).status).toBe("applied");
    expect(read(file())).not.toContain(PROXY);
    expect(zones()).toEqual([SINCE, SINCE]);
  });

  test("a key of nobody we know is an edit", () => {
    const edited = edit((ours) => (ours[WRITER]!["note"] = "mine"));
    expect(update(target, since())).toMatchObject(KEPT);
    expect(read(file())).toBe(edited);
  });

  test("one entry the user removed is not added back, both removed is no installation", () => {
    const one = edit((ours) => delete ours[WRITER]);
    expect(update(target, then())).toMatchObject(KEPT);
    expect(read(file())).toBe(one);
    const none = edit((ours) => delete ours[FULL]);
    for (const force of [false, true]) {
      expect(update(target, since(), force).status).toBe("skipped");
      expect(read(file())).toBe(none);
    }
  });

  test("a key of the host is no edit, and stays when the entry is written again", () => {
    const [key, value] = host.hostKey;
    edit((ours) => (ours[FULL]![key] = value));
    const before = treeOf(root);
    expect(verify(target, then()).status).toBe("ok");
    expect(update(target, then()).status).toBe("up-to-date");
    // The record of an install has no hash of the payload yet; the host's file is not touched.
    expect(treeOf(place.home)).toEqual(
      Object.fromEntries(
        Object.entries(before)
          .filter(([name]) => name.startsWith("home/") && name !== "home/")
          .map(([name, text]) => [name.slice("home/".length), text]),
      ),
    );
    expect(update(target, since()).status).toBe("applied");
    expect(servers()[FULL]![key]).toEqual(value);
    expect(zones()).toEqual([SINCE, SINCE]);
  });

  test("an entry another brain has a record of is left there, a former place of the vault is not", () => {
    const second = { ...place, vault: join(root, "second") };
    mkdirSync(join(second.vault, "Brain"), { recursive: true });
    install(target, envOf(second, THEN));
    const theirs = read(file());
    for (const force of [false, true]) {
      expect(update(target, since(), force)).toMatchObject({
        status: "skipped",
        brain: second.vault,
      });
      expect(read(file())).toBe(theirs);
    }
    rmSync(second.vault, { recursive: true });
    forget(place.vault, target, "hash");
    expect(update(target, since()).status).toBe("applied");
    expect(read(file())).not.toContain(JSON.stringify(second.vault).slice(1, -1));
  });

  test.each([["a list", []] as const, ["a text", "off"] as const, ["null", null] as const])(
    "%s in place of the servers is an error, forced or not",
    (_name, shape) => {
      const key = path[0]!;
      const other = edit((_, all) => (all[key] = shape));
      for (const force of [false, true]) {
        const { status, kind, error } = update(target, since(), force);
        expect({ status, kind }).toEqual({ status: "error", kind: undefined });
        expect(error).toContain(file());
        expect(error).toContain(key);
        expect(read(file())).toBe(other);
      }
    },
  );
});

describe("OpenCode", () => {
  const folder = () => join(place.home, ".config", "opencode");
  const current = () => join(folder(), "opencode.json");
  const old = () => join(folder(), "mcp.json");
  /** The entries of a release before 1.4.0, in the file OpenCode no longer reads. */
  const oldEntries = (command = "o2b") => ({
    [FULL]: { command, args: ["mcp", "--vault", place.vault], env: { VAULT_TIMEZONE: THEN } },
    [WRITER]: { command, args: ["mcp", "--writer-only", "--vault", place.vault] },
  });
  const putOld = (servers: object) => put(old(), JSON.stringify({ mcpServers: servers }));

  test("entries stay switched off when the host moves its servers into a map", () => {
    install("opencode", then());
    editServers(current(), ["mcp"], (ours) => {
      ours[FULL]!["enabled"] = false;
      ours["servers"] = {};
    });
    expect(update("opencode", then()).status).toBe("applied");
    const servers = serversIn(current(), ["mcp", "servers"]);
    expect([servers[FULL]!["disabled"], servers[WRITER]!["disabled"]]).toEqual([true, false]);
    expect(servers[FULL]!["enabled"]).toBeUndefined();
    expect(Object.keys(serversIn(current(), ["mcp"]))).toEqual(["servers"]);
  });

  test("an entry that stands in the old file alone moves to the file OpenCode reads", () => {
    putOld({ ...oldEntries(), mine: { command: "x" } });
    expect(update("opencode", then()).status).toBe("applied");
    expect(Object.keys(serversIn(old(), ["mcpServers"]))).toEqual(["mine"]);
    expect(Object.keys(serversIn(current(), ["mcp"]))).toEqual([FULL, WRITER]);
  });

  test("an edited entry of the old file stays, and brings none to the other", () => {
    const edited = putOld(oldEntries(PROXY));
    expect(update("opencode", then())).toMatchObject(KEPT);
    expect(read(old())).toBe(edited);
    expect(existsSync(current())).toBe(false);
    // Beside entries that are stale, those are written all the same.
    rmSync(old());
    install("opencode", then());
    putOld(oldEntries(PROXY));
    const kept = update("opencode", since());
    expect(kept).toMatchObject(KEPT);
    expect(kept.error).toContain(old());
    expect(kept.error).not.toContain(current());
    expect(read(current())).toContain(SINCE);
    expect(update("opencode", since(), true).status).toBe("applied");
    expect(existsSync(old())).toBe(false);
  });

  test("an old file that names us and cannot be read as JSON is an error before anything is written", () => {
    install("opencode", then());
    const before = read(current());
    const broken = put(old(), `{ "mcpServers": { "${FULL}": `);
    expect(update("opencode", since())).toMatchObject({
      status: "error",
      error: expect.stringContaining(old()),
    });
    expect([read(current()), read(old())]).toEqual([before, broken]);
  });
});

describe("Aider", () => {
  const file = () => join(place.home, ".aider.conf.yml");
  const context = (vault: string) => join(vault, ".open-second-brain", "aider-context.md");
  beforeEach(() => {
    put(file(), "model: one\n");
    install("aider", then());
  });
  /** The block names the context file of `vault`. */
  const named = (vault: string) =>
    saveLater(file(), read(file()).replace(context(place.vault), context(vault)));

  test.each(["hash", "record"] as const)(
    "the block of a vault that moved is written again, without a %s too",
    (what) => {
      forget(place.vault, "aider", what);
      named(join(root, "former"));
      expect(update("aider", then()).status).toBe("applied");
      expect(read(file())).toContain(context(place.vault));
      expect(read(file())).toStartWith("model: one\n");
      const after = treeOf(root);
      expect(update("aider", then()).status).toBe("up-to-date");
      expect(treeOf(root)).toEqual(after);
    },
  );

  test("the block of another brain is left there", () => {
    const second = { ...place, vault: join(root, "second") };
    mkdirSync(join(second.vault, "Brain"), { recursive: true });
    install("aider", envOf(second, THEN));
    const theirs = read(file());
    expect(update("aider", then())).toMatchObject({ status: "skipped", brain: second.vault });
    expect(read(file())).toBe(theirs);
  });

  test.each(["written", "hash"] as const)("a line the user added stays, %s", (what) => {
    if (what === "hash") forget(place.vault, "aider", what);
    const edited = saveLater(file(), read(file()).replace("read:\n", "read:\n  - notes.md\n"));
    expect(verify("aider", then()).status).toBe("drift");
    expect(update("aider", then())).toMatchObject(KEPT);
    expect(read(file())).toBe(edited);
    expect(update("aider", then(), true).status).toBe("applied");
    expect(read(file())).not.toContain("notes.md");
  });

  test("an update works on the recorded file, not on that of the folder it runs in", () => {
    forget(place.vault, "aider", "hash");
    named(join(root, "former"));
    const project = join(root, "project");
    const mine = put(join(project, ".aider.conf.yml"), "model: two\n");
    expect(update("aider", { ...then(), cwd: project }).status).toBe("applied");
    expect(read(file())).toContain(context(place.vault));
    expect(read(join(project, ".aider.conf.yml"))).toBe(mine);
  });
});

describe("what is said of an entry", () => {
  const file = () => join(place.home, ".cursor", "mcp.json");
  const edit = (change: Parameters<typeof editServers>[2]) =>
    editServers(file(), ["mcpServers"], change);
  beforeEach(() => void install("cursor", then()));

  test("an uninstall names the entries that were there and no other", () => {
    edit((ours) => delete ours[WRITER]);
    expect(uninstall("cursor", then()).removed_keys).toEqual([`mcpServers.${FULL}`]);
    install("cursor", then());
    edit((ours) => (delete ours[WRITER], delete ours[FULL]));
    expect(uninstall("cursor", then()).removed_keys).toEqual([]);
  });

  test("the repair of an entry the user changed says --force, that of a stale one does not", () => {
    const plain = "o2b install --target cursor --apply";
    expect(verify("cursor", since()).fix_hint).toBe(plain);
    edit((ours) => setProgram(ours[FULL]!, PROXY));
    expect(verify("cursor", then()).fix_hint).toBe(`${plain} --force`);
    edit((ours) => delete ours[FULL]);
    expect(verify("cursor", then()).fix_hint).toBe(`${plain} --force`);
    edit((ours) => delete ours[WRITER]);
    expect(verify("cursor", then()).fix_hint).toBe(plain);
  });

  test("without a record no install and no uninstall that needs one is spoken of", () => {
    edit((ours) => setProgram(ours[FULL]!, PROXY));
    expect(update("cursor", then())).toMatchObject({
      error: expect.stringContaining("after the last install"),
      hint: expect.stringMatching(/`o2b uninstall --target cursor --apply` first$/),
    });
    forget(place.vault, "cursor", "record");
    const kept = update("cursor", then());
    expect(kept).toMatchObject({
      ...KEPT,
      hint: expect.stringMatching(
        /`o2b uninstall --target cursor --apply --force-from-snippet` first$/,
      ),
    });
    expect(kept.error).toContain("hand-edited");
    expect(kept.error).not.toContain("last install");
  });
});

test("a kept entry is reported as the user's, a stale one is not", () => {
  const file = join(place.home, ".cursor", "mcp.json");
  install("cursor", then());
  expect(drifted(since())).toMatchObject([{ target: "cursor", byHand: false }]);
  editServers(file, ["mcpServers"], (ours) => setProgram(ours[FULL]!, PROXY));
  expect(drifted(since())).toMatchObject([{ target: "cursor", byHand: true }]);
});
