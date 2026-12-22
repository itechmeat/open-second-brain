/**
 * A pulse record of the private partition reaches nothing the board shows
 * (change pulse-board-door, design Decision 2, row G3; spec
 * `pulse-board-module` "The board stays in the shared partition"): not the
 * answer of a read, the snapshot, the index, the page, a session block or
 * the document of the change command. The same records in the shared
 * partition reach each of them, so an output that could never show them
 * fails here.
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
import { VIEW_PULSE_PAGE } from "../../../src/core/view/constants.ts";
import { claimViewWriter } from "../../../src/core/view/writer.ts";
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

/** Every output of a board one of whose items lies in `partition`: its name, and whether it holds the item. */
async function outputs(partition: "shared" | "private"): Promise<Record<string, boolean>> {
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
  const shard = join(partitionDir(env.storeRoot, partition), PULSE_STREAM, "dev-b");
  mkdirSync(shard, { recursive: true });
  appendFileSync(
    join(shard, `${new Date(at).toISOString().slice(0, 7)}.jsonl`),
    records.map((record) => `${JSON.stringify(record)}\n`).join(""),
  );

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
  return {
    ...Object.fromEntries(
      Object.entries(texts).map(([name, text]) => [name, text.includes(SUBJECT)]),
    ),
    // The index holds spellings and ids, never a summary.
    index: (files["spellings.json"] ?? "").includes(item),
    "any file of the board": Object.values(files).some(
      (text) => text.includes(SUBJECT) || text.includes(item),
    ),
  };
}

test("a record of the private partition reaches no output of the board", async () => {
  const shared = await outputs("shared");
  expect(Object.values(shared)).not.toContain(false);
  const kept = await outputs("private");
  expect(Object.keys(kept)).toEqual(Object.keys(shared));
  expect(Object.values(kept)).not.toContain(true);
});
