/**
 * The rollback's log exporter on a resumed run: a row a killed run
 * appended but never journaled is not appended again, while two equal
 * events of a fresh run stay two rows. And what the report of a rollback says
 * of the pinned notes of projects, which no exporter writes.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import {
  exportRecords,
  type ExportJournal,
  type StartMark,
} from "../../../src/core/store-migration/exporters.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeFleet } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";

const temp = tempDirs();
let store: TestStore;
let vault: string;
beforeEach(() => {
  store = makeTestStore("o2b-exporters-");
  vault = temp("o2b-exporters-vault-");
  mkdirSync(join(vault, "Brain", "log"), { recursive: true });
});
afterEach(() => store.cleanup());

function event(at: number): StoreRecord {
  return appendRecord(
    openStore({ root: store.root, device: "dev-a" }),
    {
      partition: "shared",
      stream: "log",
      kind: "log-event",
      agent: "t",
      body: { timestamp: new Date(at).toISOString(), event_type: "note", body: { text: "same" } },
    },
    { now: () => at },
  ).record;
}

function journal(
  started: ReadonlyMap<string, StartMark> = new Map(),
  done: ReadonlySet<string> = new Set(),
  onStart: ExportJournal["onStart"] = () => {},
): ExportJournal {
  return { done, started, onStart, onRecord: () => {} };
}

const SHARD = (): string => join(vault, "Brain", "log", "2026-11-08.dev-a.jsonl");
const rows = (): string[] => readFileSync(SHARD(), "utf8").split("\n").filter(Boolean);

describe("exportRecords, log events", () => {
  test("two equal events of a fresh run are two rows", () => {
    const records = [event(Date.UTC(2026, 10, 8, 9)), event(Date.UTC(2026, 10, 8, 9))];
    exportRecords(
      vault,
      "dev-a",
      { records, all: records },
      journal(),
      MIGRATION_HOST.preferenceText,
    );
    expect(rows()).toHaveLength(2);
  });

  test("a row a killed run appended but never journaled is not appended again", () => {
    const record = event(Date.UTC(2026, 10, 8, 9));
    const marks = new Map<string, StartMark>();
    exportRecords(
      vault,
      "dev-a",
      { records: [record], all: [record] },
      journal(new Map(), new Set(), (r, tail) => marks.set(r.id, { tail })),
      MIGRATION_HOST.preferenceText,
    );
    expect(marks.get(record.id)).toEqual({ tail: null });
    // The kill came after the append, before the journal said it was done.
    exportRecords(
      vault,
      "dev-a",
      { records: [record], all: [record] },
      journal(marks),
      MIGRATION_HOST.preferenceText,
    );
    expect(rows()).toHaveLength(1);
  });

  test("an equal row of an earlier done record does not stand in for a started one", () => {
    const first = event(Date.UTC(2026, 10, 8, 9));
    const second = event(Date.UTC(2026, 10, 8, 9));
    const marks = new Map<string, StartMark>();
    // The first run wrote and journaled `first`, journaled the start of
    // `second` and was killed before appending it.
    exportRecords(
      vault,
      "dev-a",
      { records: [first], all: [first, second] },
      journal(new Map(), new Set(), (r, tail) => marks.set(r.id, { tail })),
      MIGRATION_HOST.preferenceText,
    );
    const tailAfterFirst = JSON.parse(rows()[0]!)["h"] as string;
    marks.set(second.id, { tail: tailAfterFirst });
    exportRecords(
      vault,
      "dev-a",
      { records: [first, second], all: [first, second] },
      journal(new Map([[second.id, marks.get(second.id)!]]), new Set([first.id])),
      MIGRATION_HOST.preferenceText,
    );
    expect(rows()).toHaveLength(2);
  });
});

describe("exportRecords, signal pages", () => {
  test("never removes another signal's page that shares the file name", () => {
    const at = Date.UTC(2026, 10, 8, 9);
    const signal = appendRecord(
      openStore({ root: store.root, device: "dev-a" }),
      {
        partition: "shared",
        stream: "events",
        kind: "signal",
        agent: "t",
        body: {
          id: "sig-mine",
          path: "Brain/inbox/x.md",
          staged: false,
          frontmatter: { id: "sig-mine", topic: "mine", principle: "Mine" },
          raw: "Mine.",
        },
      },
      { now: () => at },
    ).record;
    // Another signal's page, already processed, with the same file name.
    const theirs = join(vault, "Brain", "inbox", "processed", "x.md");
    mkdirSync(join(theirs, ".."), { recursive: true });
    writeFileSync(theirs, "---\nid: sig-theirs\ntopic: theirs\nprinciple: Theirs\n---\n");
    exportRecords(
      vault,
      "dev-a",
      { records: [signal], all: [signal] },
      journal(),
      MIGRATION_HOST.preferenceText,
    );
    expect(readFileSync(join(vault, "Brain", "inbox", "x.md"), "utf8")).toContain("sig-mine");
    expect(existsSync(theirs)).toBe(true);
  });

  for (const forgotten of [false, true]) {
    const title = forgotten ? "a forgotten signal" : "a signal written back";
    test(`${title} leaves no page of its own in another lifecycle folder`, () => {
      const at = Date.UTC(2026, 10, 8, 9);
      const put = (kind: string, body: Record<string, unknown>, now: number): StoreRecord =>
        appendRecord(
          openStore({ root: store.root, device: "dev-a" }),
          { partition: "shared", stream: "events", kind, agent: "t", body },
          { now: () => now },
        ).record;
      const signal = put(
        "signal",
        { authority: "human", id: "sig-mine", topic: "mine", path: "Brain/inbox/x.md" },
        at,
      );
      const all = [signal];
      if (forgotten) {
        all.push(put("signal-removed", { authority: "human", signal: "sig-mine" }, at + 1));
      }
      const moved = join(vault, "Brain", "inbox", "processed", "x.md");
      mkdirSync(join(moved, ".."), { recursive: true });
      writeFileSync(moved, "---\nid: sig-mine\ntopic: mine\nprinciple: Mine\n---\n");
      exportRecords(
        vault,
        "dev-a",
        { records: all, all },
        journal(),
        MIGRATION_HOST.preferenceText,
      );
      expect(existsSync(moved)).toBe(false);
      expect(existsSync(join(vault, "Brain", "inbox", "x.md"))).toBe(!forgotten);
    });
  }
});

describe("exportRecords, how a page is written", () => {
  const signalAt = (path: string): StoreRecord =>
    appendRecord(
      openStore({ root: store.root, device: "dev-a" }),
      {
        partition: "shared",
        stream: "events",
        kind: "signal",
        agent: "t",
        body: {
          authority: "human",
          id: "sig-mine",
          topic: "mine",
          path,
          frontmatter: { id: "sig-mine" },
        },
      },
      { now: () => Date.UTC(2026, 10, 8, 9) },
    ).record;
  const inbox = (): string => join(vault, "Brain", "inbox");
  const write = (name: string): void => {
    const record = signalAt(`Brain/inbox/${name}`);
    mkdirSync(inbox(), { recursive: true });
    exportRecords(
      vault,
      "dev-a",
      { records: [record], all: [record] },
      journal(),
      MIGRATION_HOST.preferenceText,
    );
  };

  test("a page whose name fills the limit of the file system is written, and nothing beside it", () => {
    const name = `${"n".repeat(240)}.md`;
    write(name);
    write(name);
    expect(readdirSync(inbox())).toEqual([name]);
    expect(readFileSync(join(inbox(), name), "utf8")).toContain("sig-mine");
  });

  test.skipIf(process.platform === "win32")(
    "the page keeps its mode under a narrower umask",
    () => {
      mkdirSync(inbox(), { recursive: true });
      const page = join(inbox(), "x.md");
      writeFileSync(page, "old\n");
      chmodSync(page, 0o664);
      const umask = process.umask(0o077);
      try {
        write("x.md");
      } finally {
        process.umask(umask);
      }
      expect(readFileSync(page, "utf8")).toContain("sig-mine");
      expect(statSync(page).mode & 0o777).toBe(0o664);
    },
  );

  describe.skipIf(process.platform === "win32")("where a link stands", () => {
    const page = (): string => join(inbox(), "x.md");
    /** Write the page of a signal over a link to `file`; what then stands there. */
    const overLink = (file: string): boolean => {
      mkdirSync(inbox(), { recursive: true });
      symlinkSync(file, page());
      write("x.md");
      expect(readFileSync(page(), "utf8")).toContain("sig-mine");
      return lstatSync(page()).isSymbolicLink();
    };

    test("a link to a file of the vault stays a link", () => {
      const file = join(vault, "Brain", "linked.md");
      writeFileSync(file, "old\n");
      expect(overLink("../linked.md")).toBe(true);
      expect(readFileSync(file, "utf8")).toContain("sig-mine");
    });

    test("a write through a link reports its target below a symlinked vault", () => {
      const alias = join(temp("o2b-exporters-alias-"), "vault-link");
      symlinkSync(vault, alias, "dir");
      const file = join(vault, "Brain", "linked.md");
      writeFileSync(file, "old\n");
      mkdirSync(inbox(), { recursive: true });
      symlinkSync("../linked.md", page());
      const seen: string[] = [];
      const record = signalAt("Brain/inbox/x.md");
      exportRecords(
        alias,
        "dev-a",
        { records: [record], all: [record] },
        {
          ...journal(),
          beforeReplace: (path) => seen.push(path),
        },
        MIGRATION_HOST.preferenceText,
      );
      expect(seen).toEqual([join(alias, "Brain", "linked.md")]);
      expect(readFileSync(file, "utf8")).toContain("sig-mine");
    });

    test("a link whose file is gone gives way to the page", () => {
      const file = join(vault, "Brain", "linked.md");
      expect(overLink("../linked.md")).toBe(false);
      expect(existsSync(file)).toBe(false);
    });

    test("nothing is written outside the vault", () => {
      const file = join(temp("o2b-exporters-outside-"), "x.md");
      expect(overLink(file)).toBe(false);
      expect(existsSync(file)).toBe(false);
    });
  });

  test.skipIf(process.platform === "win32")(
    "pinned context linked from outside the vault is written into the vault",
    () => {
      const file = join(temp("o2b-exporters-outside-"), "pinned.md");
      writeFileSync(file, "theirs\n");
      const pinned = join(vault, "Brain", "pinned.md");
      symlinkSync(file, pinned);
      const record = appendRecord(openStore({ root: store.root, device: "dev-a" }), {
        partition: "shared",
        stream: "events",
        kind: "pinned-set",
        agent: "t",
        body: { authority: "human", content: "Pinned." },
      }).record;
      exportRecords(
        vault,
        "dev-a",
        { records: [record], all: [record] },
        journal(),
        MIGRATION_HOST.preferenceText,
      );
      expect(readFileSync(file, "utf8")).toBe("theirs\n");
      expect(readFileSync(pinned, "utf8")).toBe("Pinned.\n");
    },
  );
});

describe("the report of a rollback, pinned notes", () => {
  /** A project, its text (`null` clears), who wrote it and into which partition. */
  type Written = readonly [string, string | null, ("human" | "agent")?, ("shared" | "private")?];

  /** Roll one machine back that wrote `notes` after its switch: the report as text or JSON. */
  async function report(notes: ReadonlyArray<Written>, json: boolean) {
    const fleet = makeFleet(["dev-a"]);
    try {
      const machine = fleet.machine("dev-a");
      machine.use();
      expect(runMigration(machine.vault, { settleMs: 0 }).ok).toBe(true);
      const write = (partition: "shared" | "private", kind: string, body: object): void => {
        appendRecord(machine.store(), {
          partition,
          stream: "events",
          kind,
          agent: "t",
          body: { authority: "agent", ...body },
        });
      };
      write("shared", "pinned-set", { content: "The note every project shared." });
      for (const [project, content, authority = "agent", partition = "private"] of notes) {
        const kind = content === null ? "pinned-project-clear" : "pinned-project-set";
        const text = content === null ? {} : { content, expires_at: "2999-01-01T00:00:00.000Z" };
        write(partition, kind, { project, origin: null, authority, ...text });
      }
      const args = ["brain", "migrate-store", "--rollback", ...(json ? ["--json"] : [])];
      const run = await runCli([...args, "--vault", machine.vault]);
      expect({ exit: run.returncode, stderr: run.stderr }).toEqual({ exit: 0, stderr: "" });
      const page = readFileSync(join(machine.vault, "Brain", "pinned.md"), "utf8");
      return { text: run.stdout, page };
    } finally {
      fleet.cleanup();
    }
  }

  const NOTES = [
    ["alpha", "A first text of alpha."],
    ["alpha", "The text of alpha that holds."],
    ["beta", "The text of beta."],
    ["gamma", "A text of gamma."],
    ["gamma", null],
  ] as const;

  test("counts the notes of projects that the page of the shared one cannot hold", async () => {
    const { text, page } = await report(NOTES, true);
    const result = JSON.parse(text) as Record<string, unknown>;
    expect(result["project_notes_kept"]).toBe(2);
    expect(result["no_legacy_form"]).toMatchObject({
      "pinned-project-set": 4,
      "pinned-project-clear": 1,
    });
    expect(page).toBe("The note every project shared.\n");
  });

  // The text a session gets is counted, whoever wrote the one before it.
  test.each<readonly [string, number, ReadonlyArray<Written>]>([
    [
      "an agent's note after the owner's clear",
      1,
      [
        ["alpha", "The owner's text.", "human"],
        ["alpha", null, "human"],
        ["alpha", "What an agent wrote after the clear."],
      ],
    ],
    [
      "none where the owner cleared it in the partition read first",
      0,
      [
        ["alpha", "The owner's text.", "human", "shared"],
        ["alpha", null, "human"],
      ],
    ],
    [
      "the owner's note where an agent cleared its own beside it",
      1,
      [
        ["alpha", "The owner's text.", "human", "shared"],
        ["alpha", null],
      ],
    ],
    [
      "one note where both partitions hold a text",
      1,
      [
        ["alpha", "A text of the shared partition.", "agent", "shared"],
        ["alpha", "A text of the private partition."],
      ],
    ],
  ])("counts %s", async (_case, count, notes) => {
    const { text } = await report(notes, true);
    expect(JSON.parse(text)["project_notes_kept"]).toBe(count);
  });

  test("says so in words", async () => {
    const { text } = await report(NOTES, false);
    expect(text).toContain(
      "warning: the pinned notes of 2 project(s) stay in the brain store only: " +
        "Brain/pinned.md holds the one note all projects share",
    );
  });

  test("says nothing of them when no project has a note", async () => {
    const { text } = await report([["gamma", null]], false);
    expect(text).not.toContain("the pinned notes of");
  });
});
