/**
 * Raises, answers, closes, names and refreshes that alternate between two
 * vaults with separate stores in one process stay independent (spec
 * `pulse-board-module` "Vaults do not affect each other"): each board,
 * snapshot, index and change queue is the one the same operations give on
 * a vault that is alone. Promise 7 of `docs/modules/core/pulse.md`, through
 * the door.
 */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";

import { PULSE_SETTINGS } from "../helpers/pulse-settings.ts";
import { openPulse, type PulseCaller } from "../../src/core/pulse/index.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { boardFiles, viewWith } from "../core/pulse/fixtures/host-record.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

const { pulseRead, pulseWrite, refreshPulse, writePulseProjectName } = await openPulse().groups(
  "call",
  "board",
  "owner",
);

const envs: StoreEnv[] = [];
afterEach(() => {
  for (const env of envs.splice(0).toReversed()) env.cleanup();
});

/** The index of spellings on disk: the items by id, and the ids each spelling names. */
interface SpellingIndex {
  readonly items: Readonly<Record<string, unknown>>;
  readonly spellings: Readonly<Record<string, ReadonlyArray<string>>>;
}

interface Side {
  readonly env: StoreEnv;
  readonly store: StoreHandle;
  /** What every text of this vault holds. */
  readonly word: string;
}

function side(word: string): Side {
  const env = makeStoreEnv(`o2b-pulse-two-${word}-`, { dualWrite: false });
  envs.push(env);
  switchDevice(env.storeRoot);
  return { env, store: openStore({ root: env.storeRoot, device: "dev-a" }), word };
}

/** Serve `s`, as a process that answers one vault after the other. */
function enter(s: Side): void {
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = s.env.configPath;
  process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = s.env.storeRoot;
  process.env["HOME"] = join(s.env.parent, "home");
  process.env["XDG_STATE_HOME"] = join(s.env.parent, "state");
  process.env["LOCALAPPDATA"] = join(s.env.parent, "state");
}

const view = viewWith();
const callerOf = (authority: PulseCaller["authority"]): PulseCaller => ({
  project: repoProject("shared-name"),
  agent: "agent-one",
  session: "one-session",
  authority,
});

function write(s: Side, change: Record<string, unknown>, authority: PulseCaller["authority"]) {
  const answer = pulseWrite(
    { view, caller: callerOf(authority), configPath: s.env.configPath },
    withChangeText({ changes: [change] } as never),
  );
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return answer.results[0]!.token!;
}

/** The operations of one vault, one at a time, so two vaults can take turns. */
const STEPS: ReadonlyArray<(s: Side, tokens: string[]) => void> = [
  (s, tokens) => {
    tokens.push(
      write(
        s,
        { action: "raise", kind: "question", summary: `${s.word} question`, waiting: "blocked" },
        "agent",
      ),
    );
  },
  (s, tokens) => {
    tokens.push(
      write(s, { action: "raise", kind: "notice", summary: `${s.word} notice` }, "agent"),
    );
  },
  (s, tokens) => {
    write(s, { action: "answer", number: tokens[0], text: `${s.word} answer` }, "human");
  },
  (s) => {
    writePulseProjectName(s.store, "shared-name", `${s.word} name`, {
      vault: s.env.vault,
      configPath: s.env.configPath,
      agent: "owner",
      settings: PULSE_SETTINGS,
    });
  },
  (s, tokens) => {
    write(s, { action: "close", number: tokens[0], answer: `${s.word} answer` }, "agent");
  },
  (s) => {
    refreshPulse(s.store, { view, now: Date.now, configPath: s.env.configPath });
  },
];

/** What `s` shows and holds, with identifiers and times masked. */
function state(s: Side): Record<string, unknown> {
  enter(s);
  const read = pulseRead(
    { view, caller: callerOf("agent"), configPath: s.env.configPath },
    { scope: "all" },
  );
  const { ["wake"]: _wake, ...files } = boardFiles(s.store);
  const mask = (text: string): string =>
    text
      .replaceAll(/[0-9A-HJKMNP-TV-Z]{26}/gu, "<id>")
      .replaceAll(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/gu, "<time>")
      .replaceAll(
        /"(started|pid|hash|digest|stamp|size|mtime\w*)":("[^"]*"|\d+)/gu,
        '"$1":<masked>',
      );
  return { read: mask(JSON.stringify(read)), files: Object.keys(files), text: files };
}

function run(sides: ReadonlyArray<Side>): Array<Record<string, unknown>> {
  const tokens = sides.map(() => [] as string[]);
  for (const step of STEPS) {
    sides.forEach((s, i) => {
      enter(s);
      step(s, tokens[i]!);
    });
  }
  return sides.map(state);
}

test("mixed operations on two vaults leave each with its own board, snapshot, index and queue", () => {
  const [alone] = run([side("lemon")]) as [Record<string, unknown>];
  const [left, right] = [side("lemon"), side("maple")];
  const [a, b] = run([left, right]) as [Record<string, unknown>, Record<string, unknown>];
  expect(a["read"]).toBe(alone["read"]);
  expect(a["files"]).toEqual(alone["files"]);
  expect(String(b["read"])).toBe(String(a["read"]).replaceAll("lemon", "maple"));
  for (const [own, other, held] of [
    ["lemon", "maple", a],
    ["maple", "lemon", b],
  ] as const) {
    const text = JSON.stringify(held);
    expect(text).toContain(`${own} notice`);
    expect(text).not.toContain(other);
    const files = held["text"] as Record<string, string>;
    for (const file of ["board.json", "trigger-pending.json"]) expect(files[file]).toContain(own);
  }
  // Each index leads the token, the same in both vaults, to the item of its own store alone.
  const ids = [left, right].map((s) => {
    const items = readStreamRecords(s.env.storeRoot, "shared", { stream: "pulse" }).records.flatMap(
      (r) => (typeof r.body["item"] === "string" ? [r.body["item"]] : []),
    );
    return [...new Set(items)].toSorted();
  });
  expect(ids[0]).toHaveLength(2);
  expect(ids[0]!.filter((id) => ids[1]!.includes(id))).toEqual([]);
  const indexes = [left, right].map(
    (s) => JSON.parse(boardFiles(s.store)["spellings.json"]!) as SpellingIndex,
  );
  for (const [i, index] of indexes.entries()) {
    expect(Object.keys(index.items).toSorted()).toEqual(ids[i]!);
    expect([...new Set(Object.values(index.spellings).flat())].toSorted()).toEqual(ids[i]!);
  }
  expect(Object.keys(indexes[0]!.spellings).toSorted()).toEqual(
    Object.keys(indexes[1]!.spellings).toSorted(),
  );
});
