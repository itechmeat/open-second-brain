/**
 * A write-session open or commit on a switched machine judges a target
 * the store held from the store entry, never from a file left at that
 * path (change `lane-reach-residuals`, package 3, design R3, sequence A9
 * item 1): a remote open answers nothing of a frozen file at a target a
 * private removal removed, and a local `create` or `merge` commit over a
 * file the store did not take in is refused until an import settled it,
 * with the file and the store as they were. An open on a shared entry whose legacy file differs
 * describes the store entry, at either reach: the case only the
 * `validate.ts` edit of package 3 fixes, since the reach guard of package
 * 5 refuses the open at a private removal before the target is described.
 */

import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { LANE_ENTRY_REMOVE_KIND } from "../../src/core/store/lane-records.ts";
import { laneEntryInPrivate } from "../../src/core/store/lane-entry-store.ts";
import {
  lanePageExists,
  readLaneText,
  removeLanePage,
  writeLanePage,
} from "../../src/core/store/lane-pages.ts";
import { makeLaneEnv, type LaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import {
  REGION,
  call,
  callJson,
  localServer,
  server,
} from "./lane-private-partition-reach-writes-fixture.ts";

let lane: LaneEnv | null = null;
afterEach(() => {
  lane?.cleanup();
  lane = null;
});

function env(): LaneEnv {
  lane = makeLaneEnv("store", "o2b-lane-session-target-");
  return lane;
}

const TARGET = "Brain/reports/zqsessiontarget.md";
const FROZEN = "---\nkind: note\n---\n\n# zqfrozenheading\n\nzqfrozenbody of the legacy file.\n";
const ARTIFACT = "---\nkind: note\n---\n\n# zqcommitted\n\nzqcommittedbody.\n";

/**
 * The store entry at `TARGET` is written (held in `private` when
 * `privately`), then removed by a local caller, and a legacy file is left
 * at that path.
 */
function frozenAtRemovedTarget(e: LaneEnv, privately: boolean): void {
  const path = join(e.vault, TARGET);
  writeLanePage(
    e.vault,
    path,
    { kind: "note" },
    privately ? `# held\n\n${REGION}\n` : "# shared\n\nOpen text.\n",
  );
  expect(laneEntryInPrivate(e.vault, path)).toBe(privately);
  removeLanePage(e.vault, path, SNAPSHOT_GATE);
  expect(lanePageExists(e.vault, path)).toBe(false);
  const removals = e
    .laneRecords(privately ? "private" : "shared")
    .filter((r) => r.kind === LANE_ENTRY_REMOVE_KIND);
  expect(removals.length).toBeGreaterThan(0);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, FROZEN, "utf8");
  // Older than the removal: a file written after it brings the page back.
  const before = new Date("2026-01-01T00:00:00.000Z");
  utimesSync(path, before, before);
}

/** A file left at `TARGET`, a lane path the store has never held a record for. */
function fileAtNeverHeldTarget(e: LaneEnv): void {
  const path = join(e.vault, TARGET);
  expect(e.laneRecords().some((r) => String(r.body["entry"]).includes("zqsessiontarget"))).toBe(
    false,
  );
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, FROZEN, "utf8");
}

/**
 * A shared store entry at `TARGET`, written by a local caller, and a
 * legacy file with other text left at that path. Answers the entry's text
 * as the store answers it.
 */
function frozenAtSharedTarget(e: LaneEnv): string {
  const path = join(e.vault, TARGET);
  writeLanePage(e.vault, path, { kind: "note" }, "# zqentryheading\n\nzqentrybody.\n");
  expect(laneEntryInPrivate(e.vault, path)).toBe(false);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, FROZEN, "utf8");
  const text = readLaneText(e.vault, path);
  expect(text).not.toBeNull();
  expect(text).not.toBe(FROZEN);
  return text!;
}

/** The `existing` metadata an open answers for a target whose text is `text`. */
function describedAs(text: string): Record<string, unknown> {
  return {
    bytes: Buffer.byteLength(text, "utf8"),
    content_hash: createHash("sha256").update(text, "utf8").digest("hex"),
    first_heading: "zqentryheading",
  };
}

/** The marks of the frozen file an answer must not carry. */
const FROZEN_MARKS = {
  heading: "zqfrozenheading",
  hash: createHash("sha256").update(FROZEN, "utf8").digest("hex"),
  bytes: `"bytes":${Buffer.byteLength(FROZEN, "utf8")}`,
};

describe("a frozen file at a removed target", () => {
  test("a remote open at a target a private removal removed does not describe the file", async () => {
    const e = env();
    frozenAtRemovedTarget(e, true);
    const answer = await call(server(e), "brain_write_session", {
      op: "open",
      kind: "artifact",
      target: TARGET,
      prompt: "zqremote prompt",
    });
    const flat = answer.replaceAll("\\", "");
    expect(
      Object.entries(FROZEN_MARKS)
        .filter(([, mark]) => flat.includes(mark))
        .map(([k]) => k),
    ).toEqual([]);
  });

  test("a remote open on a shared entry whose legacy file differs describes the entry", async () => {
    const e = env();
    const text = frozenAtSharedTarget(e);
    const opened = await callJson(server(e), "brain_write_session", {
      op: "open",
      kind: "artifact",
      target: TARGET,
      prompt: "zqremote prompt",
    });
    expect(String(opened["session_id"] ?? "")).not.toBe("");
    expect(opened["existing"]).toEqual(describedAs(text));
  });

  test("a local open on a shared entry whose legacy file differs describes the entry", async () => {
    const e = env();
    const text = frozenAtSharedTarget(e);
    const opened = await callJson(localServer(e), "brain_write_session", {
      op: "open",
      kind: "artifact",
      target: TARGET,
      prompt: "zqlocal prompt",
    });
    expect(String(opened["session_id"] ?? "")).not.toBe("");
    expect(opened["existing"]).toEqual(describedAs(text));
  });

  async function commitLocally(e: LaneEnv, intent: "create" | "merge") {
    const local = localServer(e);
    const opened = await callJson(local, "brain_write_session", {
      op: "open",
      kind: "artifact",
      target: TARGET,
      intent,
      prompt: "zqlocal prompt",
    });
    const session = String(opened["session_id"] ?? "");
    expect(session).not.toBe("");
    const submitted = await callJson(local, "brain_write_session", {
      op: "submit",
      session_id: session,
      text: ARTIFACT,
    });
    const committed =
      submitted["status"] === "needs-review"
        ? await callJson(local, "brain_write_session", { op: "approve", session_id: session })
        : submitted;
    const file = existsSync(join(e.vault, TARGET))
      ? readFileSync(join(e.vault, TARGET), "utf8")
      : null;
    const entry = readLaneText(e.vault, join(e.vault, TARGET));
    return { committed, file, entry };
  }

  // The store did not take the text of the file in, so it may be the only copy:
  // the commit waits for the import and leaves the file and the store alone.
  test.each([
    ["create", "a removed target", (e: LaneEnv) => frozenAtRemovedTarget(e, false)],
    ["merge", "a removed target", (e: LaneEnv) => frozenAtRemovedTarget(e, false)],
    ["create", "a target the store never held", fileAtNeverHeldTarget],
    ["merge", "a target the store never held", fileAtNeverHeldTarget],
  ] as const)(
    "a local %s commit at %s, over a file left there, is refused as unsettled",
    async (intent, _, leaveFile) => {
      const e = env();
      leaveFile(e);
      const { committed, file, entry } = await commitLocally(e, intent);
      const answer = JSON.stringify(committed);
      expect({
        done: committed["status"] === "done",
        unsettled: answer.includes("may be the only copy of its text"),
        wayOut: answer.includes("o2b brain migrate-store"),
        described: answer.includes("zqfrozen"),
      }).toEqual({ done: false, unsettled: true, wayOut: true, described: false });
      expect({ file, entry }).toEqual({ file: FROZEN, entry: null });
    },
  );

  test("local control: a local open at a removed target with no file left opens", async () => {
    const e = env();
    const path = join(e.vault, TARGET);
    writeLanePage(e.vault, path, { kind: "note" }, "# shared\n\nOpen text.\n");
    removeLanePage(e.vault, path, SNAPSHOT_GATE);
    const opened = await callJson(localServer(e), "brain_write_session", {
      op: "open",
      kind: "artifact",
      target: TARGET,
      prompt: "zqlocal prompt",
    });
    expect(String(opened["session_id"] ?? "")).not.toBe("");
    expect(JSON.stringify(opened)).not.toContain("zqfrozenheading");
  });
});
