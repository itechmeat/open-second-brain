/**
 * The note of a project (change lighter-faster-context, design D14): one
 * register per project and origin in each partition, resolved by authority,
 * then clock. The end date is data of the record and never decides the fold,
 * so machines whose clocks stand on both sides of it agree. Its hash in a
 * state digest is one an older digest lacks, and the fold of the shared note
 * keeps its fingerprint.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { appendRecord } from "../../../src/core/store/appender.ts";
import {
  foldPinned,
  foldPinnedProjects,
  noteInForce,
  noteOver,
  pinnedFingerprint,
  pinnedProjectsFingerprint,
} from "../../../src/core/store/fold-pinned.ts";
import { readEntitiesOf } from "../../../src/core/store/read/store-entities.ts";
import { readPartitionView } from "../../../src/core/store/partition-view.ts";
import { buildDigestBody, readPartition } from "../../../src/core/store/state-digest.ts";
import { compareDigests } from "../../../src/core/store/state-digest-compare.ts";
import { partitionDir, type RecordBody } from "../../../src/core/store-engine/index.ts";
import { authored, rec, seededRandom, shuffled } from "./fixtures/fold-records.ts";
import { makeTempStore, type TempStore } from "./fixtures/temp-store.ts";

const T = Date.UTC(2026, 10, 6, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const ORIGIN = "a".repeat(64);
const OTHER_ORIGIN = "b".repeat(64);
const ENDS = new Date(T + 14 * DAY).toISOString();

const SET = "pinned-project-set";
const CLEAR = "pinned-project-clear";

interface Note {
  readonly ms?: number;
  readonly device?: string;
  readonly authority?: "human" | "agent" | "model";
  readonly project?: string;
  readonly origin?: string | null;
  readonly content?: string;
  readonly expires_at?: string;
}

const setBody = (note: Note = {}): RecordBody =>
  authored(note.authority ?? "agent", {
    project: note.project ?? "api",
    origin: note.origin === undefined ? ORIGIN : note.origin,
    content: note.content ?? "the port is 1",
    expires_at: note.expires_at ?? ENDS,
  });

const set = (note: Note = {}) =>
  rec({ device: note.device ?? "dev-a", physical: note.ms ?? T, kind: SET, body: setBody(note) });

const clear = (note: Note = {}) =>
  rec({
    device: note.device ?? "dev-a",
    physical: note.ms ?? T,
    kind: CLEAR,
    body: authored(note.authority ?? "agent", {
      project: note.project ?? "api",
      origin: note.origin === undefined ? ORIGIN : note.origin,
    }),
  });

let tmp: TempStore | null = null;
afterEach(() => {
  tmp?.cleanup();
  tmp = null;
});

describe("the fold of the project notes", () => {
  test("each project and each origin of one name has a register of its own", () => {
    const fold = foldPinnedProjects([
      set({ content: "one" }),
      set({ content: "two", origin: OTHER_ORIGIN }),
      set({ content: "linked", origin: null }),
      set({ content: "other", project: "web" }),
    ]);
    expect(fold.note("api", ORIGIN)?.content).toBe("one");
    expect(fold.note("api", OTHER_ORIGIN)?.content).toBe("two");
    expect(fold.note("api", null)?.content).toBe("linked");
    expect(fold.note("web", ORIGIN)?.content).toBe("other");
    expect(fold.note("web", null)).toBeUndefined();
    expect(fold.notes).toHaveLength(4);
  });

  test("the stronger authority wins, then the later clock; the end date goes with the text", () => {
    const later = new Date(T + 30 * DAY).toISOString();
    const first = set({ content: "first" });
    const second = set({ ms: T + 1, device: "dev-b", content: "second", expires_at: later });
    const human = set({ ms: T - 5, authority: "human", content: "mine" });
    for (const order of [
      [first, second],
      [second, first],
    ]) {
      expect(foldPinnedProjects(order).note("api", ORIGIN)).toMatchObject({
        content: "second",
        expiresAt: later,
        authority: "agent",
        cleared: false,
        winner: second.id,
      });
    }
    const ruled = foldPinnedProjects([first, second, human]).note("api", ORIGIN);
    expect(ruled).toMatchObject({ content: "mine", authority: "human", expiresAt: ENDS });
    expect(ruled?.history.map((entry) => entry.record.id)).toEqual([human.id, first.id, second.id]);
  });

  test("a clear empties its own register alone, and a later write pins again", () => {
    const records = [
      set({ content: "one" }),
      set({ content: "two", origin: OTHER_ORIGIN }),
      clear({ ms: T + 1 }),
    ];
    const fold = foldPinnedProjects(records);
    expect(fold.note("api", ORIGIN)).toMatchObject({
      content: null,
      cleared: true,
      expiresAt: null,
    });
    expect(fold.note("api", OTHER_ORIGIN)?.content).toBe("two");
    const again = foldPinnedProjects([...records, set({ ms: T + 2, content: "again" })]);
    expect(again.note("api", ORIGIN)).toMatchObject({ content: "again", cleared: false });
  });

  test("a record that does not say whose it is or when it ends is rejected, never applied", () => {
    const whole = setBody();
    const broken: RecordBody[] = [
      { ...whole, project: "" },
      { ...whole, project: 7 },
      { ...whole, origin: "git.example/org/api" },
      { ...whole, content: ["x"] },
      { ...whole, expires_at: "soon" },
      { ...whole, authority: "nobody" },
    ];
    for (const field of ["project", "origin", "content", "expires_at", "authority"]) {
      broken.push(Object.fromEntries(Object.entries(whole).filter(([key]) => key !== field)));
    }
    const records = broken.map((body, i) => rec({ physical: T + i, kind: SET, body }));
    const fold = foldPinnedProjects(records);
    expect(fold.notes).toEqual([]);
    expect(fold.rejected.map((r) => r.id)).toEqual(records.map((r) => r.id));
  });

  test("any order of delivery, with lines delivered twice, folds the same", () => {
    const rng = seededRandom(27);
    const records = Array.from({ length: 60 }, (_, i) => {
      const note: Note = {
        ms: T + Math.floor(rng() * 20),
        device: `dev-${"abc"[i % 3]}`,
        authority: rng() < 0.2 ? "human" : "agent",
        project: rng() < 0.5 ? "api" : "web",
        origin: rng() < 0.3 ? null : rng() < 0.5 ? ORIGIN : OTHER_ORIGIN,
        content: `note ${i}`,
      };
      return rng() < 0.2 ? clear(note) : set(note);
    });
    const expected = pinnedProjectsFingerprint(foldPinnedProjects(records));
    for (let round = 0; round < 5; round++) {
      const delivered = shuffled(rng, [...records, ...records.slice(0, 20)]);
      expect(pinnedProjectsFingerprint(foldPinnedProjects(delivered))).toEqual(expected);
    }
  });

  test("the shared note's fold and fingerprint see nothing of a project's note", () => {
    const shared = rec({
      physical: T,
      kind: "pinned-set",
      body: authored("agent", { content: "shared" }),
    });
    const before = pinnedFingerprint(foldPinned([shared]));
    expect(before).toEqual({ content: "shared", cleared: false, winner: shared.id, rejected: [] });
    expect(
      pinnedFingerprint(foldPinned([shared, set({ ms: T + 1 }), clear({ ms: T + 2 })])),
    ).toEqual(before);
    expect(foldPinnedProjects([shared]).notes).toEqual([]);
  });
});

describe("the note in force", () => {
  const until = (days: number): string => new Date(T + days * DAY).toISOString();
  /** What is in force of `records` so many days after T: its text, "cleared", or "ended: " and the text. */
  const inForce = (records: ReturnType<typeof set>[], days: number): string => {
    const note = noteInForce(foldPinnedProjects(records).note("api", ORIGIN)!, T + days * DAY);
    if (note.text === null) return "cleared";
    return note.ended ? `ended: ${note.text.content}` : note.text.content;
  };
  const owners = (ms: number, content: string, days: number) =>
    set({ ms, authority: "human", content, expires_at: until(days) });
  const agents = (ms: number, content: string, days: number) =>
    set({ ms, content, expires_at: until(days) });

  test("the stronger note holds until it ends, then the later one of an agent follows", () => {
    const records = [owners(T, "owner", 5), agents(T + 1, "agent", 9)];
    expect(inForce(records, 4)).toBe("owner");
    expect(inForce(records, 5)).toBe("agent");
    // The one that was in force last is the one that is said to have ended.
    expect(inForce(records, 9)).toBe("ended: agent");
    expect(inForce([owners(T, "owner", 9), agents(T + 1, "agent", 5)], 9)).toBe("ended: owner");
  });

  test("a note older than the ended one never comes back", () => {
    expect(inForce([agents(T, "older", 60), owners(T + 1, "owner", 5)], 6)).toBe("ended: owner");
    // Nor one that a later note replaced while the stronger one was in force.
    const replaced = [
      owners(T, "owner", 5),
      agents(T + 1, "replaced", 60),
      agents(T + 2, "agent", 7),
    ];
    expect(inForce(replaced, 6)).toBe("agent");
    expect(inForce(replaced, 8)).toBe("ended: agent");
  });

  test("a clear removes what was there, and a weaker note written after it is in force", () => {
    const ownerClears = clear({ ms: T + 1, authority: "human" });
    const before = agents(T, "before", 60);
    expect(inForce([before, ownerClears], 2)).toBe("cleared");
    const records = [before, ownerClears, agents(T + 2, "after", 9)];
    expect(inForce(records, 2)).toBe("after");
    expect(inForce(records, 10)).toBe("ended: after");
  });

  test("a clear behind a stronger note waits for its end, and what it removed stays gone", () => {
    const waiting = [owners(T, "owner", 5), agents(T + 1, "agent", 60), clear({ ms: T + 2 })];
    expect(inForce(waiting, 4)).toBe("owner");
    expect(inForce(waiting, 6)).toBe("cleared");
  });

  test("among the later ones authority goes before the clock again", () => {
    const model = set({ ms: T + 2, authority: "model", content: "model", expires_at: until(60) });
    const records = [owners(T, "owner", 5), agents(T + 1, "agent", 7), model];
    expect(inForce(records, 6)).toBe("agent");
    expect(inForce(records, 8)).toBe("model");
  });
});

describe("a note over two registers of it", () => {
  const until = (days: number): string => new Date(T + days * DAY).toISOString();
  const note = (ms: number, content: string, days: number, authority?: "human") =>
    set({
      ms,
      content,
      expires_at: until(days),
      ...(authority === undefined ? {} : { authority }),
    });
  /** What is in force of the note whose first register holds `first` and whose second `second`. */
  const inForce = (
    first: ReturnType<typeof set>[],
    second: ReturnType<typeof set>[],
    days: number,
  ): string => {
    const registers = [first, second].map((held) => foldPinnedProjects(held).note("api", ORIGIN));
    const { text, ended } = noteInForce(noteOver(registers), T + days * DAY);
    if (text === null) return "cleared";
    return ended ? `ended: ${text.content}` : text.content;
  };

  test("the first one's note holds while it lasts, whatever the second holds of no higher authority", () => {
    expect(inForce([note(T, "first", 9)], [note(T + 1, "second", 60)], 2)).toBe("first");
    expect(inForce([note(T, "first", 9, "human")], [note(T + 1, "second", 60, "human")], 2)).toBe(
      "first",
    );
    expect(inForce([], [note(T, "second", 9)], 2)).toBe("second");
    expect(inForce([note(T, "first", 9)], [], 2)).toBe("first");
  });

  test("once it ended or was cleared, a later one of the second is in force, an older one never", () => {
    for (const [first, gone] of [
      [[note(T + 1, "first", 1)], "ended: first"],
      [[note(T, "first", 9), clear({ ms: T + 1 })], "cleared"],
      [[clear({ ms: T + 1, authority: "human" })], "cleared"],
    ] as const) {
      expect(inForce([...first], [note(T + 2, "later", 9)], 2)).toBe("later");
      expect(inForce([...first], [note(T, "older", 60)], 2)).toBe(gone);
      // The older one is gone here, so it keeps nothing back that came after it.
      const both = [note(T, "older", 60), note(T + 2, "later", 9)];
      expect(inForce([...first], both, 2)).toBe("later");
    }
  });

  test("the owner's note holds in whichever it stands until it ends, whatever an agent does beside it", () => {
    for (const ms of [T, T + 5]) {
      const owners = [note(ms, "owner's", 5, "human")];
      const beside = [note(T + 1, "agent's", 60), clear({ ms: T + 2 }), note(T + 3, "agent's", 60)];
      for (const agents of [beside.slice(0, 1), beside.slice(0, 2), beside]) {
        expect(inForce(owners, agents, 2)).toBe("owner's");
        expect(inForce(agents, owners, 2)).toBe("owner's");
      }
      // After its end what came later follows, and nothing that it had taken the place of.
      const after = ms === T ? "agent's" : "ended: owner's";
      expect(inForce(owners, beside, 6)).toBe(after);
      expect(inForce(beside, owners, 6)).toBe(after);
    }
    // The owner's own clear in the first removes it.
    const cleared = [clear({ ms: T + 1, authority: "human" })];
    expect(inForce(cleared, [note(T, "owner's", 60, "human")], 2)).toBe("cleared");
  });
});

describe("the project notes in a state digest", () => {
  const digestOf = (store: TempStore) => {
    const shards = readPartition(partitionDir(store.root, "shared"));
    // No topic record is written here, so the topic share of a digest is a constant.
    return buildDigestBody("shared", shards, { isRecordKind: () => false, fingerprint: () => [] });
  };
  const write = (store: TempStore, ms: number, kind: string, body: RecordBody, stream = "events") =>
    appendRecord(
      store.open("dev-a"),
      { partition: "shared", stream: stream as "events", kind, agent: "agent-1", body },
      { now: () => ms },
    );

  test("the hash follows the notes and not the clock; the shared note's hash stays as it was", () => {
    tmp = makeTempStore("o2b-pinned-project-digest-");
    write(tmp, T, "pinned-set", authored("agent", { content: "shared" }));
    const before = digestOf(tmp).folds;
    write(tmp, T + 1, SET, setBody());
    const after = digestOf(tmp).folds;
    expect(after.pinned).toBe(before.pinned);
    expect(after["pinned-projects"]).not.toBe(before["pinned-projects"]);
    // The same records read long after the note ended.
    const now = Date.now;
    Date.now = () => T + 400 * DAY;
    try {
      expect(digestOf(tmp).folds).toEqual(after);
    } finally {
      Date.now = now;
    }
  });

  test("a digest of an earlier release has no such hash: one cut, no divergence", () => {
    tmp = makeTempStore("o2b-pinned-project-older-");
    write(tmp, T, SET, setBody());
    const body = digestOf(tmp);
    const { "pinned-projects": _left, ...older } = body.folds;
    const publish = (device: string, folds: Record<string, string>) =>
      appendRecord(
        tmp!.open(device),
        {
          partition: "shared",
          stream: "digests",
          kind: "state-digest",
          agent: "doctor",
          body: { ...body, folds } as unknown as RecordBody,
        },
        { now: () => T + 10 },
      );
    publish("dev-old", older);
    publish("dev-new", { ...body.folds });
    const read = () => {
      const { root } = tmp!.open("dev-new");
      const view = readPartitionView(partitionDir(root, "shared"), {}, T + 20);
      const { findings } = compareDigests({
        partition: "shared",
        records: view.digestRecords,
        retireRecords: view.retireRecords,
        nowMs: T + 20,
      });
      return findings.filter((finding) => finding.kind === "divergent");
    };
    expect(read()).toEqual([]);
    // Two that carry it are compared.
    publish("dev-third", { ...body.folds, "pinned-projects": "0".repeat(64) });
    expect(read()).toMatchObject([{ fold: "pinned-projects", devices: [{}, {}] }]);
  });
});

describe("the read of a project's note", () => {
  test("each partition the machine holds keeps its own register", () => {
    tmp = makeTempStore("o2b-pinned-project-read-");
    const store = tmp.open("dev-a");
    const put = (partition: "shared" | "private", content: string) =>
      appendRecord(store, {
        partition,
        stream: "events",
        kind: SET,
        agent: "agent-1",
        body: setBody({ content }),
      });
    put("shared", "for every machine");
    put("private", "for this one");
    const read = (partition: "shared" | "private", origin: string | null = ORIGIN) =>
      readEntitiesOf(store).pinnedProjects.get(partition)?.note("api", origin);
    expect(read("shared")?.content).toBe("for every machine");
    expect(read("private")?.content).toBe("for this one");
    expect(read("shared", null)).toBeUndefined();
    expect(read("shared", OTHER_ORIGIN)).toBeUndefined();
  });
});
