/**
 * A pulse record of the private partition reaches nothing the board shows
 * (change pulse-board-door, design Decision 2, row G3; spec
 * `pulse-board-module` "The board stays in the shared partition"): not the
 * answer of a read, the snapshot, the index, the page, a session block or
 * the document of the change command. The same records in the shared
 * partition reach each of them, so an output that could never show them
 * fails here. What the board answers and writes is also the same as on a
 * brain without the private record, so no count, token or refusal tells
 * that it is there.
 */
import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import { pulseRead, pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { runPulseDispatcher } from "../../../src/core/pulse/trigger-run.ts";
import { resetFreezeMarkerCache } from "../../../src/core/brain/freeze-marker.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { VIEW_PULSE_PAGE } from "../../../src/core/paths/index.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { boardFiles, viewWith } from "./fixtures/host-record.ts";
import { repoProject } from "./fixtures/project.ts";
import { projectRec, raiseRec, ref } from "./fixtures/records.ts";

const leave: Array<() => void> = [];
afterEach(() => {
  for (const restore of leave.splice(0).toReversed()) restore();
  resetFreezeMarkerCache();
  forgetMachineStateCache();
});

const SUBJECT = "Kept to one machine";
const PROJECT = "sample-notes-box";

const caller: PulseCaller = {
  project: repoProject(PROJECT),
  agent: "agent-one",
  session: "partition-session",
  authority: "agent",
};

interface Outputs {
  /** Each output of the board by name, and whether it holds the item. */
  readonly holds: Readonly<Record<string, boolean>>;
  /** The same outputs and the files of the board, with identifiers and times masked. */
  readonly texts: Readonly<Record<string, string>>;
}

/** `text` without what differs between two runs of the same calls. */
const masked = (text: string, parent: string): string =>
  text
    .replaceAll(parent, "<folder>")
    // In JSON the separators of a Windows path are escaped.
    .replaceAll(JSON.stringify(parent).slice(1, -1), "<folder>")
    .replaceAll(/[0-9A-HJKMNP-TV-Z]{26}/gu, "<id>")
    .replaceAll(/[0-9a-f]{64}/gu, "<sum>")
    .replaceAll(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/gu, "<time>")
    .replaceAll(
      /"(pid|size|mtime_ms|ctime_ms|settled)":\s*("[^"]*"|[\d.]+|true|false)/gu,
      '"$1":<masked>',
    );

/** The outputs of a board one of whose items lies in `partition`; `null`: a board without that item. */
async function outputs(partition: "shared" | "private" | null): Promise<Outputs> {
  const env = makeStoreEnv("o2b-pulse-partition-", { dualWrite: false });
  leave.push(() => env.cleanup());
  const parent = realpathSync(env.parent);
  const page = join(parent, "view");
  const work = join(parent, PROJECT);
  mkdirSync(page);
  mkdirSync(join(work, ".git"), { recursive: true });
  appendFileSync(env.configPath, `agent_name: partition-agent\nview_target: '${page}'\n`);
  switchDevice(env.storeRoot);
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  const store = openStore({ root: env.storeRoot, device: "dev-a" });
  claimViewWriter(store, { agent: "t", now: Date.now });
  const view = viewWith();
  const call = { view, caller, configPath: env.configPath };
  // The first refresh of a board queues nothing, so the second raise is the one the command hears.
  for (const summary of ["The baseline", "For everyone"]) {
    pulseWrite(call, withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }));
  }

  const at = Date.now() - 60_000;
  const project_id = ref(at);
  const item = ref(at + 1);
  const records = [
    projectRec({ at, device: "dev-b", key: PROJECT, id: project_id, letters: "kq" }),
    raiseRec({
      at: at + 1,
      device: "dev-b",
      item,
      project_id,
      n: 1,
      kind: "notice",
      summary: SUBJECT,
    }),
  ];
  if (partition !== null) {
    const shard = join(partitionDir(env.storeRoot, partition), PULSE_STREAM, "dev-b");
    mkdirSync(shard, { recursive: true });
    appendFileSync(
      join(shard, `${new Date(at).toISOString().slice(0, 7)}.jsonl`),
      records.map((record) => `${JSON.stringify(record)}\n`).join(""),
    );
  }

  const { snapshot } = refreshPulse(store, { view, now: Date.now, configPath: env.configPath });
  const block = pulseSessionBlock({
    vault: null,
    workspaceDir: work,
    configPath: env.configPath,
    view,
    webAddress: () => null,
  });
  const files = boardFiles(store);
  const documents: string[] = [];
  await runPulseDispatcher(store, {
    now: Date.now,
    configPath: env.configPath,
    settings: view.host,
    host: {
      ...pulseDispatcherHost(),
      runCommand: async ({ input }) => {
        documents.push(input);
        return {
          status: 0,
          signal: null,
          timedOut: false,
          error: null,
          truncated: false,
          stdout: "",
          stderr: "",
          stopFailure: null,
        };
      },
    },
  });
  const texts: Record<string, string> = {
    answer: JSON.stringify(pulseRead(call, { scope: "all" })),
    "answer by token": JSON.stringify(pulseRead(call, { tokens: ["kq1"] })),
    snapshot: JSON.stringify(snapshot),
    "snapshot file": files["board.json"] ?? "",
    page: readFileSync(join(page, VIEW_PULSE_PAGE), "utf8"),
    block,
    "change document": documents.join("\n"),
  };
  for (const [name, text] of Object.entries(texts)) {
    if (name !== "answer by token") expect(`${name}: ${text}`).toContain("For everyone");
  }
  const refusedWrite = pulseWrite(
    call,
    withChangeText({ changes: [{ action: "close", number: "kq1", answer: "Closed" }] }),
  );
  const all: Record<string, string> = {
    ...texts,
    "write by token": JSON.stringify(refusedWrite),
    "names of the files": Object.keys(files).toSorted().join(" "),
    "index file": files["spellings.json"] ?? "",
  };
  return {
    holds: {
      ...Object.fromEntries(
        Object.entries(texts).map(([name, text]) => [name, text.includes(SUBJECT)]),
      ),
      // The index holds spellings and ids, never a summary.
      index: (files["spellings.json"] ?? "").includes(item),
      "any file of the board": Object.values(files).some(
        (text) => text.includes(SUBJECT) || text.includes(item),
      ),
    },
    texts: Object.fromEntries(
      Object.entries(all).map(([name, text]) => [name, masked(text, parent)]),
    ),
  };
}

test("a record of the private partition reaches no output of the board", async () => {
  const shared = await outputs("shared");
  expect(Object.values(shared.holds)).not.toContain(false);
  const kept = await outputs("private");
  expect(Object.keys(kept.holds)).toEqual(Object.keys(shared.holds));
  expect(Object.values(kept.holds)).not.toContain(true);
  const without = await outputs(null);
  expect(kept.texts).toEqual(without.texts);
  // The shared record shows in each of them, so an equal text means it is absent.
  for (const name of Object.keys(without.texts).filter((n) => n !== "names of the files"))
    expect(`${name}: ${shared.texts[name]}`).not.toBe(`${name}: ${without.texts[name]}`);
});
