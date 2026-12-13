/**
 * The kept vaults of released versions (`tests/fixtures/released-stores/`)
 * as files: exactly the listed versions, each a whole store of its
 * release, none holding a machine path or a project. And, on synthetic
 * inputs, that the comparison of earlier bytes and the assertion of each
 * command row can fail. No case starts a process.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { parseArchive } from "../helpers/tree-archive.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { REPO_ROOT } from "../../scripts/surface-snapshot.ts";
import {
  RELEASED_COMMANDS,
  RELEASED_SCENARIO,
  RELEASED_STORES_DIR,
  RELEASED_VERSIONS,
  commandBreach,
  earlierBytesBroken,
  releasedStoreFile,
  type ReleasedCommand,
} from "./released-stores.ts";

const mkTemp = tempDirs();

const STORE = ".open-second-brain-store";

function fixture(version: string): ReturnType<typeof parseArchive> {
  return parseArchive(readFileSync(releasedStoreFile(REPO_ROOT, version), "utf8"));
}

describe("the kept vaults", () => {
  test("the fixtures are the listed versions", () => {
    const files = readdirSync(join(REPO_ROOT, ...RELEASED_STORES_DIR.split("/"))).toSorted();
    expect(files).toEqual(RELEASED_VERSIONS.map((version) => `${version}.txt`).toSorted());
  });

  for (const version of RELEASED_VERSIONS) {
    test(`${version} is a whole store of its release`, () => {
      const parsed = fixture(version);
      expect(parsed.values.get("release")).toBe(version);
      const paths = [...parsed.files.keys()];
      expect(paths).toContain(`${STORE}/shared/store.json`);
      expect(paths).toContain(`${STORE}/private/store.json`);
      for (const stream of ["shared/events", "shared/log", "private/topics"]) {
        const shard = new RegExp(`^${STORE.replaceAll(".", "\\.")}/${stream}/.+\\.jsonl$`);
        expect(
          paths.some((path) => shard.test(path)),
          `${version}: no shard of ${stream}`,
        ).toBe(true);
      }
    });

    test(`${version} holds no machine path and no project`, () => {
      for (const [path, bytes] of fixture(version).files) {
        for (const line of bytes.toString("utf8").split("\n")) {
          for (const root of ["/home/", "/Users/", "/tmp/"]) {
            expect(line.includes(root), `${version} ${path} holds ${root}`).toBe(false);
          }
          if (!path.endsWith(".jsonl") || line === "") continue;
          const body = (JSON.parse(line) as { body?: Record<string, unknown> }).body ?? {};
          const project = body["project"];
          expect(
            typeof project === "string" && project !== "",
            `${version} ${path} names a project`,
          ).toBe(false);
        }
      }
    });
  }
});

/** The right output of each command row, as the current code prints it. */
function rightOutput(command: ReleasedCommand): unknown {
  const s = RELEASED_SCENARIO;
  switch (command.name) {
    case "repair status":
      return { off: { all: false } };
    case "repair run":
      return { ok: true };
    case "doctor":
      return { errors: [] };
    case "preference":
      return { preference: { principle: s.preferencePrinciple, status: "confirmed" } };
    case "signal":
      return { signals: [{ principle: s.signalPrinciple }] };
    case "topic list":
      return { topics: [{ title: s.topicTitle }] };
  }
}

function row(name: ReleasedCommand["name"]): ReleasedCommand {
  const found = RELEASED_COMMANDS.find((command) => command.name === name);
  if (found === undefined) throw new Error(`no command row ${name}`);
  return found;
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

describe("the command assertions can fail", () => {
  for (const command of RELEASED_COMMANDS) {
    test(`${command.name}: the right output passes, and a failure exit is a breach`, () => {
      expect(commandBreach(command, 0, json(rightOutput(command)))).toBeNull();
      expect(
        commandBreach(command, 0, json(rightOutput(command)).replace(/\n/g, "\r\n")),
      ).toBeNull();
      expect(commandBreach(command, 1, json(rightOutput(command)))).not.toBeNull();
    });
  }

  test("repairs left off are a breach of the status row", () => {
    expect(commandBreach(row("repair status"), 0, json({ off: { all: true } }))).not.toBeNull();
  });

  test("a repair run that is not ok is a breach", () => {
    expect(commandBreach(row("repair run"), 0, json({ ok: false }))).not.toBeNull();
  });

  test("a doctor error is a breach", () => {
    expect(commandBreach(row("doctor"), 0, json({ errors: ["broken"] }))).not.toBeNull();
  });

  test("another principle and a candidate status are breaches of the preference row", () => {
    const pref = row("preference");
    const principle = { principle: "Something else.", status: "confirmed" };
    expect(commandBreach(pref, 0, json({ preference: principle }))).not.toBeNull();
    const candidate = { principle: RELEASED_SCENARIO.preferencePrinciple, status: "candidate" };
    expect(commandBreach(pref, 0, json({ preference: candidate }))).not.toBeNull();
  });

  test("no signal and two signals are breaches of the signal row", () => {
    const signal = row("signal");
    expect(commandBreach(signal, 0, json({ signals: [] }))).not.toBeNull();
    const one = { principle: RELEASED_SCENARIO.signalPrinciple };
    expect(commandBreach(signal, 0, json({ signals: [one, one] }))).not.toBeNull();
  });

  test("no topic and another title are breaches of the topic row", () => {
    const topics = row("topic list");
    expect(commandBreach(topics, 0, json({ topics: [] }))).not.toBeNull();
    expect(commandBreach(topics, 0, json({ topics: [{ title: "Other" }] }))).not.toBeNull();
  });
});

describe("the byte comparison can fail", () => {
  const SHARD = `${STORE}/shared/events/dev-a/2026-11.jsonl`;
  const IDENTITY = `${STORE}/shared/store.json`;
  const FORMAT = `${STORE}/FORMAT.md`;
  const shipped = Buffer.from("# the shipped format page\n");
  const entries = new Map<string, Buffer>([
    [SHARD, Buffer.from('{"line":1}\n{"line":2}\n')],
    [IDENTITY, Buffer.from('{"store_id":"x","format":1}\n')],
    [FORMAT, Buffer.from("# the release's format page\n")],
  ]);

  function vaultWith(changes: Record<string, string | null>): string {
    const dir = mkTemp("o2b-released-compare-");
    for (const [path, bytes] of entries) {
      const change = changes[path];
      if (change === null) continue;
      const file = join(dir, ...path.split("/"));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, change ?? bytes);
    }
    return dir;
  }

  test("the fixture's own bytes break nothing, and the shipped format page is allowed", () => {
    expect(earlierBytesBroken(entries, vaultWith({}), shipped)).toEqual([]);
    const shippedPage = vaultWith({ [FORMAT]: shipped.toString() });
    expect(earlierBytesBroken(entries, shippedPage, shipped)).toEqual([]);
  });

  test("a shard with one changed character in an earlier line is returned", () => {
    const dir = vaultWith({ [SHARD]: '{"line":1}\n{"line":3}\n{"line":4}\n' });
    expect(earlierBytesBroken(entries, dir, shipped)).toEqual([SHARD]);
  });

  test("a shorter shard is returned", () => {
    expect(earlierBytesBroken(entries, vaultWith({ [SHARD]: '{"line":1}\n' }), shipped)).toEqual([
      SHARD,
    ]);
  });

  test("a shard with lines added after the fixture's bytes is not returned", () => {
    const dir = vaultWith({ [SHARD]: '{"line":1}\n{"line":2}\n{"line":3}\n' });
    expect(earlierBytesBroken(entries, dir, shipped)).toEqual([]);
  });

  test("a changed store.json is returned", () => {
    const dir = vaultWith({ [IDENTITY]: '{"store_id":"y","format":1}\n' });
    expect(earlierBytesBroken(entries, dir, shipped)).toEqual([IDENTITY]);
  });

  test("a missing file is returned", () => {
    expect(earlierBytesBroken(entries, vaultWith({ [IDENTITY]: null }), shipped)).toEqual([
      IDENTITY,
    ]);
  });

  test("a format page with other bytes than the fixture's and the shipped page's is returned", () => {
    const dir = vaultWith({ [FORMAT]: "# another page\n" });
    expect(earlierBytesBroken(entries, dir, shipped)).toEqual([FORMAT]);
  });
});
