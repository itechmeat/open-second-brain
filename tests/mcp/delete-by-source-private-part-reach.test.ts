/**
 * A caller below local reach is shown a placeholder where a page holds a
 * private part. `brain_delete_by_source` refuses to remove an original or a
 * derived page with such a part, in the plan and in the confirmed run, and
 * answers for a hidden original as for a missing one.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { PRIVATE_PARTS_HELD_CODE, TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { deleteBySource } from "../../src/core/sources/source-cleanup.ts";
import {
  putSourceArchive,
  readSourceArchiveEntry,
} from "../../src/core/sources/provenance/source-archive.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { writeLanePage } from "../../src/core/store/lane-pages.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { makeLaneEnv, type LaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { SOURCE_CLEANUP_EFFECTS } from "../helpers/destructive-effects.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";

const SOURCE = "Notes/source.md";
const PART = "<private>zqhiddenwords</private>";
const OPEN_TEXT = "# Source\n\nopen words\n";
const HELD_TEXT = `${OPEN_TEXT}${PART}\n`;
const SIGNAL = "Brain/inbox/sig-derived.md";
const signalText = (body: string): string =>
  `---\nid: sig-derived\nkind: brain-signal\nsource:\n  - "[[Notes/source.md]]"\n---\n\n${body}\n`;

const lanes: LaneEnv[] = [];
afterEach(() => {
  for (const lane of lanes.splice(0).toReversed()) lane.cleanup();
});

/** A machine with these files, and the answer of the tool for a caller of `reach`. */
function machine(
  mode: "legacy" | "store",
  files: Readonly<Record<string, string>>,
  reach?: typeof TRANSPORT_REACH.local,
): { readonly vault: string; readonly call: (args?: object) => Promise<string> } {
  const lane = makeLaneEnv(mode, "o2b-forget-held-");
  lanes.push(lane);
  const { vault } = lane;
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(vault, rel)), { recursive: true });
    writeFileSync(join(vault, rel), text);
  }
  const server = new MCPServer(
    { vault, configPath: lane.env.configPath },
    reach !== undefined ? { reach } : undefined,
  );
  const call = async (args: object = {}): Promise<string> => {
    try {
      const answer = await server.callTool("brain_delete_by_source", {
        source_file: SOURCE,
        ...args,
      });
      return `ok: ${JSON.stringify(answer)}`
        .split(vault)
        .join("<vault>")
        .replace(/"(snapshot_run_id|audit_record_id)":"[^"]*"/g, '"$1":"<id>"');
    } catch (err) {
      const { message, code } = err as Error & { code?: string };
      return `error: ${code} ${message}`;
    }
  };
  return { vault, call };
}

const WITH_ORIGINALS = { include_originals: true };
const CONFIRMED = { include_originals: true, confirm: true };

describe.each(["legacy", "store"] as const)("a forget below local reach, %s", (mode) => {
  test("of an original with a private part is refused, in the plan and in the write", async () => {
    const { vault, call } = machine(mode, { [SOURCE]: HELD_TEXT });
    const plan = await call(WITH_ORIGINALS);
    expect(plan).toStartWith(`error: ${PRIVATE_PARTS_HELD_CODE}`);
    expect(plan).not.toContain("zqhiddenwords");
    expect(await call(CONFIRMED)).toBe(plan);
    expect(readFileSync(join(vault, SOURCE), "utf8")).toBe(HELD_TEXT);
  });

  test("that leaves the original goes through", async () => {
    const { vault, call } = machine(mode, { [SOURCE]: HELD_TEXT });
    expect(await call()).toStartWith("ok:");
    expect(await call({ confirm: true })).toStartWith("ok:");
    expect(existsSync(join(vault, SOURCE))).toBe(true);
  });

  test("of an original without one goes through", async () => {
    const { vault, call } = machine(mode, { [SOURCE]: OPEN_TEXT });
    expect(await call(CONFIRMED)).toStartWith("ok:");
    expect(existsSync(join(vault, SOURCE))).toBe(false);
  });

  test("of a hidden original reads as of a missing one", async () => {
    const hidden = machine(mode, { [SOURCE]: `---\nvisibility: private\n---\n${HELD_TEXT}` });
    const answers = [await hidden.call(WITH_ORIGINALS), await hidden.call(CONFIRMED)];
    const missing = machine(mode, {});
    expect([await missing.call(WITH_ORIGINALS), await missing.call(CONFIRMED)]).toEqual(answers);
    expect(existsSync(join(hidden.vault, SOURCE))).toBe(true);
  });

  test("on the owner's machine takes the original with its private part", async () => {
    const { vault, call } = machine(mode, { [SOURCE]: HELD_TEXT }, TRANSPORT_REACH.local);
    expect(await call(CONFIRMED)).toStartWith("ok:");
    expect(existsSync(join(vault, SOURCE))).toBe(false);
  });
});

describe("a derived page that is a file", () => {
  test("with a private part refuses the forget below local reach, and nothing goes", async () => {
    const files = { [SOURCE]: OPEN_TEXT, [SIGNAL]: signalText(`open ${PART}`) };
    const { vault, call } = machine("legacy", files);
    const plan = await call();
    expect(plan).toStartWith(`error: ${PRIVATE_PARTS_HELD_CODE}`);
    expect(plan).not.toContain("zqhiddenwords");
    expect(await call({ confirm: true })).toBe(plan);
    expect(await call(CONFIRMED)).toBe(plan);
    for (const [rel, text] of Object.entries(files)) {
      expect(readFileSync(join(vault, rel), "utf8")).toBe(text);
    }
  });

  test("without one goes, and with one it goes on the owner's machine", async () => {
    const open = machine("legacy", { [SIGNAL]: signalText("open") });
    expect(await open.call({ confirm: true })).toStartWith("ok:");
    expect(existsSync(join(open.vault, SIGNAL))).toBe(false);
    const own = machine("legacy", { [SIGNAL]: signalText(PART) }, TRANSPORT_REACH.local);
    expect(await own.call({ confirm: true })).toStartWith("ok:");
    expect(existsSync(join(own.vault, SIGNAL))).toBe(false);
  });
});

describe.each(["legacy", "store"] as const)("the archived text of a source, %s", (mode) => {
  const cite = (vault: string, name: string, source: string, hash: string, meta = {}): void =>
    void writeLanePage(
      vault,
      join(vault, "Brain/sources", name),
      { kind: "brain-source", source_path: source, source_archive_hash: hash, ...meta },
      "A summary.",
      { overwrite: true },
    );

  test("goes with the last page that cites it", async () => {
    const { vault, call } = machine(mode, {}, TRANSPORT_REACH.local);
    const { hash } = putSourceArchive(vault, "archived words\n");
    cite(vault, "own.md", SOURCE, hash);
    for (const answer of [await call(), await call({ confirm: true })]) {
      expect(answer).toContain(`Brain/.archives/${hash}.txt`);
    }
    expect(readSourceArchiveEntry(vault, hash)).toBeNull();
  });

  test("stays for a page the caller may not see", async () => {
    const { vault, call } = machine(mode, {});
    const { hash } = putSourceArchive(vault, "archived words\n");
    cite(vault, "own.md", SOURCE, hash);
    cite(vault, "hidden.md", "Notes/other.md", hash, { visibility: ["private"] });
    const answer = await call({ confirm: true });
    expect(answer).toContain("Brain/sources/own.md");
    expect(answer).not.toContain("hidden.md");
    expect(readSourceArchiveEntry(vault, hash)).not.toBeNull();
  });
});

test("a private part written after the plan keeps its file, and the answer names it", () => {
  const { vault } = machine("legacy", { [SOURCE]: OPEN_TEXT, [SIGNAL]: signalText("open") });
  const plan = withPrivateWithheld(true, () =>
    deleteBySource(
      vault,
      SOURCE,
      {
        ...SOURCE_CLEANUP_EFFECTS,
        snapshotGate: (at, reason, op, options) =>
          SOURCE_CLEANUP_EFFECTS.snapshotGate(
            at,
            reason,
            (snapshot) => {
              writeFileSync(join(vault, SOURCE), HELD_TEXT);
              writeFileSync(join(vault, SIGNAL), signalText(PART));
              return op(snapshot);
            },
            options,
          ),
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        confirm: true,
        includeOriginals: true,
      },
    ),
  );
  expect(plan.deleted).toEqual([]);
  expect(plan.failed.map(({ path }) => path)).toEqual([SIGNAL, SOURCE]);
  expect(readFileSync(join(vault, SOURCE), "utf8")).toBe(HELD_TEXT);
  expect(readFileSync(join(vault, SIGNAL), "utf8")).toBe(signalText(PART));
});
