import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The board's step inside a whole dream pass (task-board WP12 12.2;
 * design D8, L1, L2, L4.9, L7, L7.2; spec board-dream "The dream finds
 * candidates in this store's sessions" (the summary line), "Deterministic
 * board steps need no model", "A brain with no dream owner gets the
 * deterministic board steps only", "Board work in the dream fails open",
 * "Cards stay out of topic planning", "The dream's board work is
 * private"). The parts one by one: `dream-step.test.ts`.
 */
import { collectBetweenSteps } from "../../../src/core/runtime/collect-garbage.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import * as expire from "../../../src/core/board/expire.ts";
import { BOARD_STEP_FAILED, BOARD_TRIGGERS_WITHHELD } from "../../../src/core/board/dream-step.ts";
import * as triggers from "../../../src/core/board/triggers.ts";
import { TRIGGERS_WITHHELD_UNREADABLE } from "../../../src/core/board/triggers.ts";
import { DreamNotOwnerError } from "../../../src/core/dream/owner/gate.ts";
import { claimDreamOwner } from "../../../src/core/dream/owner/owner.ts";
import { readDreamWork } from "../../../src/core/dream/queue/queue.ts";
import * as dreamModule from "../../../src/core/dream/dream.ts";
import { testTopicStep } from "../../helpers/topic-operations.ts";
import { TEST_BOARD, TEST_DREAM } from "../../helpers/board-dream.ts";
import { loadedBoardPageStep } from "../../helpers/board-page-step.ts";
import { dream } from "../../helpers/dream.ts";
import { openUpkeep } from "../../../src/core/upkeep/index.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { readTriggers } from "../../../src/core/commitments/triggers/store.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { readTopicPlanOutcome } from "../../helpers/topic-plan-outcome.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import {
  DREAM_MARKER,
  claudeSession,
  dreamEnv,
  liveRequest,
  onDay,
  ownDream,
  proposals,
  readsOf,
  type DreamEnv,
} from "./fixtures/dream.ts";
import { boardRecords, card, pledge, writeSource } from "./fixtures/projection.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";
import { VIEW_PASS_HOST } from "../../../src/core/maintenance/pulse-operations.ts";
import { TRANSITION_IMPORT } from "../../helpers/store-migration-operations.ts";
import { DREAM_GROUPS } from "../../helpers/view-ports.ts";

const { dreamPassHost } = await openUpkeep().dreamSteps();

let env: DreamEnv | undefined;
const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  setSystemTime();
  env?.e.cleanup();
  env = undefined;
});

const setup = (prefix: string, options: Parameters<typeof dreamEnv>[1] = {}): DreamEnv => {
  const d = (env = dreamEnv(prefix, { switched: true, ...options }));
  writeSource(d.e.vault);
  return d;
};

const queueItems = (d: DreamEnv): number => readDreamWork(d.store()).items.size;
const boardDue = (d: DreamEnv, now: Date) =>
  readTriggers(d.e.vault, { now }).records.filter((r) => r.kind === "board_due");

/** Every file under `dir` with the text it holds (empty for a folder that does not exist). */
function filesUnder(dir: string): Array<[string, string]> {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((rel) => join(dir, rel))
    .filter((path) => statSync(path).isFile())
    .map((path) => [path, readFileSync(path, "latin1")]);
}

describe("the step in a live pass on the dream owner's device (12.2)", () => {
  test("the summary's board part counts the logs of this machine admitted and withheld, names no path, and says where other machines' sessions go; one queue item, the admitted log's offer (WP14 14.1b: the production)", async () => {
    const d = setup("o2b-dream-pass-owned-");
    ownDream(d.e);
    const linked = join(d.e.parent, "linked");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(linked, { recursive: true });
    const { writeVaultPointer } = await import("../../../src/core/brain/portability/pointer.ts");
    writeVaultPointer(linked, d.e.vault);
    const { writeFileSync } = await import("node:fs");
    const log = (session: string, cwd: string) => {
      const path = claudeSession(d.home, session, [{ role: "user", text: "Hello there." }]);
      const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
      writeFileSync(
        path,
        lines.map((l) => JSON.stringify({ ...JSON.parse(l), cwd })).join("\n") + "\n",
      );
      return path;
    };
    const mine = log("s-mine", linked);
    log("s-other", join(d.e.parent, "elsewhere"));
    card(d.e.vault, "Quiet card");
    const before = queueItems(d);
    const reads = await readsOf(d);
    const summary = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: onDay(31),
      boardReads: reads,
      configPath: defaultConfigPath(),
    });
    expect(summary.board).toEqual({
      summary:
        "board: 1 session log(s) of this machine admitted for this machine's board, " +
        "1 withheld (other workspaces); sessions of other machines reach their own boards " +
        "through live capture there only",
      offeredLogs: 1,
      withheldLogs: 1,
      logsRead: true,
      warnings: [],
    });
    expect(JSON.stringify(summary)).not.toContain(mine);
    expect(proposals(d.e).map(([, kind]) => kind)).toEqual(["quiet"]);
    expect(summary.topics).toBeDefined();
    expect(queueItems(d)).toBe(before + 1);
    const offered = [...readDreamWork(d.store()).items.values()].find(
      (item) => item.body.operation === "board-candidates",
    );
    expect(offered?.body.subject).toBe(mine);
  });

  test("through a real caller (o2b brain dream), with no reads handed in by a fixture: the board part counts this machine's logs admitted and withheld (review of WP12, ruling 2)", async () => {
    const d = setup("o2b-dream-pass-caller-");
    ownDream(d.e);
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const linked = join(d.e.parent, "linked");
    mkdirSync(linked, { recursive: true });
    const { writeVaultPointer } = await import("../../../src/core/brain/portability/pointer.ts");
    writeVaultPointer(linked, d.e.vault);
    for (const [session, cwd] of [
      ["s-mine", linked],
      ["s-other", join(d.e.parent, "elsewhere")],
    ] as const) {
      const path = claudeSession(d.home, session, [{ role: "user", text: "Hello there." }]);
      const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
      writeFileSync(
        path,
        lines.map((l) => JSON.stringify({ ...JSON.parse(l), cwd })).join("\n") + "\n",
      );
    }
    const original = dreamModule.dream;
    const seen: Array<ReturnType<typeof dream>> = [];
    const spy = spyOn(dreamModule, "dream").mockImplementation((...args) => {
      const summary = original(...args);
      seen.push(summary);
      return summary;
    });
    restores.push(() => spy.mockRestore());
    const res = await runCli(["brain", "dream", "--vault", d.e.vault, "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: d.e.configPath },
    });
    expect(res.returncode).toBe(0);
    expect(seen[0]!.board).toMatchObject({ offeredLogs: 1, withheldLogs: 1, logsRead: true });
  });

  test("a dry run, and a machine that is not the dream owner, write nothing and the summary has no board part", () => {
    const d = setup("o2b-dream-pass-dry-");
    card(d.e.vault, "Quiet card");
    const records = boardRecords(d.e.storeRoot, "private").length;
    const dry = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: onDay(31),
      dryRun: true,
      configPath: defaultConfigPath(),
    });
    expect(dry.board).toBeUndefined();
    // Device dev-b claims the role and settles it with one look of its own.
    claimDreamOwner(openStore({ root: d.e.storeRoot, device: "dev-b" }), "codex", {
      writer: "o2b",
      authority: "human",
    });
    withDeviceId("dev-b", () => ownDream(d.e));
    let refused: unknown;
    try {
      dream(d.e.vault, {
        platformDirsEnv: processDirsEnv(),
        now: onDay(31),
        configPath: defaultConfigPath(),
      });
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(DreamNotOwnerError);
    expect(boardRecords(d.e.storeRoot, "private").length).toBe(records);
  });

  test("a brain with no dream owner: expiry and the quiet question run on this device, no queue item, no due trigger off the view writer's device", () => {
    const d = setup("o2b-dream-pass-unbound-");
    const candidate = card(d.e.vault, "Old candidate", { column: "inbox", origin: "candidate" });
    card(d.e.vault, "Quiet card");
    pledge(d.e.vault, "Send the signed form", "2026-11-02");
    const before = queueItems(d);
    const at = onDay(31);
    const summary = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: at,
      configPath: defaultConfigPath(),
    });
    expect(summary.board?.warnings).toEqual([]);
    expect(summary.board?.logsRead).toBe(false);
    expect(proposals(d.e).map(([, kind]) => kind)).toEqual(["quiet"]);
    const states = boardRecords(d.e.storeRoot, "private")
      .filter((r) => r.record.kind === "card-expire")
      .map((r) => r.record.body["rule"]);
    expect(states).toEqual(["expiry"]);
    expect(candidate).toMatch(/^c-/u);
    expect(queueItems(d)).toBe(before);
    expect(boardDue(d, at)).toEqual([]);
  });

  test("a machine that does not hold the private partition: nothing written, no board part (design L2)", () => {
    const d = setup("o2b-dream-pass-unheld-", { partitions: ["shared"] });
    const summary = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: onDay(31),
      configPath: defaultConfigPath(),
    });
    expect(summary.board).toBeUndefined();
    expect(boardRecords(d.e.storeRoot, "private")).toEqual([]);
  });

  test("a vault that keeps its legacy tree (the gate hands the pass no store): the board's own store runs the unbound brain's parts under this device's pass lock", () => {
    const d = setup("o2b-dream-pass-legacy-", { switched: false });
    card(d.e.vault, "Quiet card");
    pledge(d.e.vault, "Send the signed form", "2026-11-02");
    const locks = mock(TEST_DREAM.withDreamPassLock);
    const board = {
      ...TEST_BOARD,
      dream: { ...TEST_DREAM, withDreamPassLock: locks as typeof TEST_DREAM.withDreamPassLock },
    };
    const at = onDay(31);
    const summary = dream(
      d.e.vault,
      { platformDirsEnv: processDirsEnv(), now: at, configPath: defaultConfigPath() },
      dreamPassHost(
        board,
        VIEW_PULSE,
        VIEW_BOARD,
        VIEW_PASS_HOST,
        loadedBoardPageStep(),
        DREAM_GROUPS,
        testTopicStep,
        collectBetweenSteps,
        TRANSITION_IMPORT,
      ),
    );
    expect(summary.board?.warnings).toEqual([]);
    expect(proposals(d.e).map(([, kind]) => kind)).toEqual(["quiet"]);
    expect(locks).toHaveBeenCalledTimes(1);
    expect(boardDue(d, at)).toEqual([]);
  });

  test("the first board part throws: the later board parts run, the topic and view passes complete, the warning names the part and quotes nothing", () => {
    const d = setup("o2b-dream-pass-fail-open-");
    ownDream(d.e);
    card(d.e.vault, "Quiet card");
    const spy = spyOn(expire, "expireInbox").mockImplementation(() => {
      throw new Error("a transcript line zqquotedzq");
    });
    restores.push(() => spy.mockRestore());
    const summary = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: onDay(31),
      configPath: defaultConfigPath(),
    });
    expect(summary.board?.warnings).toEqual([
      {
        code: BOARD_STEP_FAILED,
        message: "the board's expiry step failed; the other board steps ran",
      },
    ]);
    expect(JSON.stringify(summary)).not.toContain("zqquotedzq");
    expect(proposals(d.e).map(([, kind]) => kind)).toEqual(["quiet"]);
    expect(summary.topics).toBeDefined();
    expect(summary.view).toBeDefined();
  });

  test("trigger pages that cannot be read: the summary's board part warns board-triggers-withheld with their number and nothing else (review of WP12, ruling 3)", () => {
    const d = setup("o2b-dream-pass-triggers-withheld-");
    ownDream(d.e);
    const spy = spyOn(triggers, "raiseDueTriggers").mockReturnValue({
      withheld: TRIGGERS_WITHHELD_UNREADABLE,
      unreadablePages: 2,
    });
    restores.push(() => spy.mockRestore());
    const summary = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: onDay(1),
      configPath: defaultConfigPath(),
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(summary.board?.warnings).toEqual([
      {
        code: BOARD_TRIGGERS_WITHHELD,
        message: "due-soon triggers not raised: 2 trigger page(s) could not be read",
      },
    ]);
  });
});

describe("nothing of the board in what the dream keeps or shares (brief point 2)", () => {
  test("a marker in every card title and in a log's path is in no file of the vault, no file of the shared partition and not in the summary", async () => {
    const d = setup("o2b-dream-pass-marker-");
    ownDream(d.e);
    card(d.e.vault, `Quiet ${DREAM_MARKER} card`);
    card(d.e.vault, `Old ${DREAM_MARKER} candidate`, { column: "inbox", origin: "candidate" });
    liveRequest(d.e.vault, `Rename ${DREAM_MARKER} button`, "rename the button please", "s-m");
    claudeSession(d.home, "s-m", [{ role: "user", text: "Fix the login page." }], DREAM_MARKER);
    const summary = dream(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      now: onDay(31),
      boardReads: await readsOf(d),
      configPath: defaultConfigPath(),
    });
    expect(
      proposals(d.e)
        .map(([, kind]) => kind)
        .toSorted(),
    ).toEqual(["quiet", "quiet", "quote-missing"]);
    expect(JSON.stringify(summary)).not.toContain(DREAM_MARKER);
    for (const [path, text] of [
      ...filesUnder(d.e.vault),
      ...filesUnder(join(d.e.storeRoot, "shared")),
    ]) {
      expect({ path, found: text.includes(DREAM_MARKER) }).toEqual({ path, found: false });
    }
  });
});

describe("cards stay out of topic planning (spec board-dream)", () => {
  test("open cards without a topic that share a subject: no topic from them, no topic record names a card, and the count of records no topic holds is the one without the cards", () => {
    const counts: number[] = [];
    for (const withCards of [false, true]) {
      const d = setup(`o2b-dream-pass-topics-${String(withCards)}-`);
      ownDream(d.e);
      const ids = withCards
        ? Array.from({ length: 6 }, (_, i) => card(d.e.vault, `Plan the garden party, part ${i}`))
        : [];
      const summary = dream(d.e.vault, {
        platformDirsEnv: processDirsEnv(),
        now: onDay(1),
        configPath: defaultConfigPath(),
      });
      expect(summary.topics).toBeDefined();
      counts.push(readTopicPlanOutcome(d.e.configPath)?.unassigned ?? 0);
      const topicText = [
        ...filesUnder(join(d.e.storeRoot, "shared")),
        ...filesUnder(join(d.e.storeRoot, "private")),
      ]
        // The topic records: the `topics` stream of either partition (not the temp folder's name).
        .filter(([path]) => relative(d.e.storeRoot, path).split(sep)[1] === "topics")
        .map(([, text]) => text)
        .join("\n");
      for (const id of ids) expect(topicText).not.toContain(id);
      setSystemTime();
      d.e.cleanup();
      env = undefined;
    }
    expect(counts[1]).toBe(counts[0]);
  });
});
