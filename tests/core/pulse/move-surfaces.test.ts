import { PULSE_SETTINGS } from "../../helpers/pulse-settings.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Listings, session block, compact answer, board document and trigger
 * document after a move (change pulse-notices, design D10.1 point 8 & test 3).
 */
import { afterEach, describe, expect, test } from "bun:test";

import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { PULSE_MOVE_KIND, PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCaller,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { movePulseItem } from "../../../src/core/pulse/move.ts";
import { writePulseProjectName } from "../../../src/core/pulse/project-names.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { boardForBrowser } from "../../../src/core/pages/pulse/web-board.ts";
import { pulseNotifications } from "../../../src/core/pages/pulse/web-notify.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { storeWrite } from "../../../src/core/store/store-write.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { foldOn, machines, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const DEVICE = "dev-a";
const stores: TestStore[] = [];
const mkTemp = tempDirs();
const extraDirs: string[] = [];

afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
  for (const d of extraDirs.splice(0).toReversed()) rmSync(d, { recursive: true, force: true });
});

function gitDir(name: string): string {
  const base = mkTemp("o2b-move-surf-");
  extraDirs.push(base);
  const dir = join(base, name);
  mkdirSync(join(dir, ".git"), { recursive: true });
  return dir;
}

const agentIn = (name: string): PulseCaller => ({
  project: repoProject(name),
  agent: "agent-1",
  session: `${name}-s`,
  authority: "agent",
});

function withMachine<T>(m: Machine, fn: () => T): T {
  const prevRoot = process.env[STORE_ROOT_ENV];
  process.env[STORE_ROOT_ENV] = m.root;
  try {
    return withDeviceId(m.device, fn);
  } finally {
    if (prevRoot === undefined) delete process.env[STORE_ROOT_ENV];
    else process.env[STORE_ROOT_ENV] = prevRoot;
  }
}

function write(m: Machine, caller: PulseCaller, input: PulseWriteInput) {
  return withMachine(m, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
}

function raise(
  m: Machine,
  caller: PulseCaller,
  kind: "question" | "notice",
  summary: string,
): string {
  const answer = write(m, caller, {
    changes: [
      { action: "raise", kind, summary, ...(kind === "notice" ? {} : { waiting: "blocked" }) },
    ],
  });
  if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

describe("listings, board document, notifications and trigger after a move", () => {
  test("updates pages, counts, session block, compact answer, board document and trigger with moved", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    const a1 = raise(m, alpha, "question", "Alpha stays here");
    const a2 = raise(m, alpha, "notice", "Move me to beta");
    const b1 = raise(m, beta, "question", "Beta ask first");
    expect([a1, a2, b1]).toEqual(["aa1", "aa2", "ba1"]);

    const store = openStore({ root: m.root, device: DEVICE });
    withMachine(m, () =>
      writePulseProjectName(store, "beta-app", "Beta Service", {
        vault: null,
        agent: "owner",
        settings: PULSE_SETTINGS,
        configPath: defaultConfigPath(),
      }),
    );
    const snapBefore = withMachine(m, () =>
      refreshPulse(store, { view: PULSE_VIEW_OPERATIONS, now: Date.now }),
    ).snapshot;
    const webBefore = { ...boardForBrowser(snapBefore, { markdownPage: null }), revision: 1 };

    // Append the move directly so we can inspect refreshPulse().changes for the trigger document.
    const movedItemId = foldOn(m)
      .groups.get("alpha-app")!
      .items.find((i) => i.number === a2)!.id;
    const betaId = foldOn(m).projects.get("beta-app")!.id;
    withMachine(m, () => {
      storeWrite(
        () => [
          {
            stream: PULSE_STREAM,
            kind: PULSE_MOVE_KIND,
            agent: "owner",
            scope: null,
            topic: null,
            body: {
              item: movedItemId,
              project_id: betaId,
              claim: { n: 2 },
              authority: "human",
            },
          },
        ],
        { store },
      );
    });

    const refreshed = withMachine(m, () =>
      refreshPulse(store, { view: PULSE_VIEW_OPERATIONS, now: Date.now }),
    );
    const snapAfter = refreshed.snapshot;

    // 1. Trigger document: one `moved` change under beta-app, none for alpha-app.
    expect(refreshed.changes.changes).toHaveLength(1);
    expect(refreshed.changes.changes[0]).toMatchObject({
      op: "moved",
      token: "ba2",
      previous_token: "aa2",
      item: movedItemId,
      project: "beta-app",
      project_name: "Beta Service",
      summary: "Move me to beta",
      // The rendered text of a `moved` change: the record carries no text,
      // so the English fixed sentence stands.
      text: "Moved to another project by the owner.",
      // The record carries no sentence: it is the product's template, and
      // the owner made the change, so no voice says it (change
      // pulse-writing-language); the summary's first sentence is kept.
      spoken_text: null,
      spoken: null,
      spoken_summary: "Move me to beta",
      language: null,
    });

    // 2. Board document & notifications: beta-app has `ba2` with last_change.op === "moved",
    //    alpha-app lost the row, notification title is "Pulse: Beta Service: moved" with summary body.
    const webAfter = { ...boardForBrowser(snapAfter, { markdownPage: null }), revision: 2 };
    const alphaWeb = webAfter.groups.find((g) => g.name === "alpha-app")!;
    const betaWeb = webAfter.groups.find((g) => g.name === "beta-app")!;
    expect(alphaWeb.items.map((i) => i.token)).toEqual(["aa1"]);
    expect(betaWeb.items.map((i) => i.token)).toEqual(["ba1", "ba2"]);
    expect(betaWeb.items.find((i) => i.token === "ba2")?.last_change?.op).toBe("moved");
    expect(webAfter.counts.waiting_for_owner).toBe(2);
    expect(webAfter.counts.news).toBe(1);

    const notifs = pulseNotifications(webBefore, webAfter);
    expect(notifs).toHaveLength(1);
    expect(notifs[0]).toMatchObject({
      item: movedItemId,
      token: "ba2",
      title: "Pulse: Beta Service: moved",
      body: "Move me to beta",
    });

    // 3. Markdown page: item moved from alpha-app section to Beta Service section.
    const md = renderPulsePage(snapAfter);
    const alphaSection = md.slice(md.indexOf("## alpha-app"), md.indexOf("## Beta Service"));
    const betaSection = md.slice(md.indexOf("## Beta Service"));
    expect(alphaSection).not.toContain("Move me to beta");
    expect(betaSection).toContain("=ba2");
    expect(betaSection).toContain("Move me to beta");

    // 4. Session block: alpha loses the notice, beta shows ba1 and ba2.
    const alphaDir = gitDir("alpha-app");
    const betaDir = gitDir("beta-app");
    const blockAlpha = withMachine(m, () =>
      pulseSessionBlock({
        view: PULSE_VIEW_OPERATIONS,
        webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
        vault: null,
        workspaceDir: alphaDir,
        maxChars: 4000,
      }),
    );
    const blockBeta = withMachine(m, () =>
      pulseSessionBlock({
        view: PULSE_VIEW_OPERATIONS,
        webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
        vault: null,
        workspaceDir: betaDir,
        maxChars: 4000,
      }),
    );
    expect(blockAlpha).not.toContain("Move me to beta");
    expect(blockBeta).toContain("=ba2");
    expect(blockBeta).toContain("Move me to beta");

    // 5. Compact answer of pulseRead for both projects.
    const readAlpha = withMachine(m, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: alpha, configPath: defaultConfigPath() },
        { scope: "project" },
      ),
    );
    const readBeta = withMachine(m, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: beta, configPath: defaultConfigPath() },
        { scope: "project" },
      ),
    );
    expect(readAlpha.status).toBe("ok");
    expect(readBeta.status).toBe("ok");
    if (readAlpha.status === "ok" && "groups" in readAlpha) {
      expect(readAlpha.groups[0]?.items.map((i) => i.token)).toEqual(["aa1"]);
    }
    if (readBeta.status === "ok" && "groups" in readBeta) {
      expect(readBeta.groups[0]?.items.map((i) => i.token)).toEqual(["ba1", "ba2"]);
    }

    // Also verify movePulseItem updates snapshot immediately.
    const res = withMachine(m, () =>
      movePulseItem(store, "ba2", "aa", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    expect(res).toMatchObject({ kind: "moved", previousToken: "ba2", token: "aa3" });
  });
});
