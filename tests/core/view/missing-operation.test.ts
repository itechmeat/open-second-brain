/**
 * An operation a caller left out is refused by name at the entry, before
 * the store or the view folder is read or written: one row for each entry
 * and each member its run needs. The store of these runs answers no read,
 * so a check that came after the first one would fail with another error.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { DreamOptions, DreamRunSummary } from "../../../src/core/dream/index.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { viewDreamPassStep, withViewPass } from "../../../src/core/view/dream-view-step.ts";
import { isMissingOperation } from "../../../src/core/view/ports.ts";
import {
  passPulsePage,
  pulsePageFile,
  pulsePageLocation,
  refreshPulsePage,
  renderPulsePage,
} from "../../../src/core/view/pulse-page.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { openTopics } from "../../../src/core/topics/index.ts";
import { openView } from "../../../src/core/view/index.ts";
import { VIEW_WRITER_ROLE } from "../../helpers/view-writer.ts";
import { PULSE_PAGE_PORTS, VIEW_PORTS } from "../../helpers/view-ports.ts";
import { makeAutoViewEnv, seedWriterStore, type AutoViewEnv } from "./fixtures/auto-env.ts";

let env: AutoViewEnv;

beforeEach(() => {
  env = makeAutoViewEnv("o2b-view-missing-");
  seedWriterStore(env.root);
});

afterEach(() => env.cleanup());

/** Every file under the environment with its bytes and time. */
function tree(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => {
      const path = join(e.parentPath, e.name);
      return `${path} ${statSync(path).mtimeMs} ${Bun.hash(readFileSync(path))}`;
    })
    .toSorted();
}

/** A store no entry may touch before its check. */
const UNREAD = new Proxy({} as StoreHandle, {
  get: (_target, key) => {
    throw new Error(`the store was read: ${String(key)}`);
  },
});

type Loose = Record<string, unknown>;

const STEP: Loose = {
  minBudgetMs: 0,
  pageExists: () => {
    throw new Error("the board page was looked for");
  },
  refresh: () => {
    throw new Error("the board page was written");
  },
};

const { applyLargeEdit, claimViewWriter, keptLargeEdit, requestViewWriter, runTopicShowWithPage } =
  await openView().groups("accept", "topicPage", "writer");

/** What the page of one topic takes from its caller. */
const SHOW = await openTopics().groups("pages", "show");

const PORTS: Loose = { ...VIEW_PORTS, boardPage: STEP };

/** What the text of the pulse page takes from the board. */
const PAGE_TEXT = [
  "orderPulseGroups",
  "pulseDetailsBlocks",
  "pulseDetailsSpans",
  "pulseReplaces",
  "pulseSections",
  "pulseShownDeadline",
  "pulseShownName",
  "pulseShownStale",
  "pulseTally",
  "pulseTokenMarks",
  "PULSE_LINE_BREAK_CHARS",
  "PULSE_OUTSIDE_GROUP",
  "PULSE_OUTSIDE_ID",
  "PULSE_PAGE_LOCK",
  "PULSE_STATE_DIR",
  "PULSE_STRINGS",
];
const PULSE = [
  "renderPage",
  "refreshPage",
  "viewWriterOf",
  "servedAddress",
  "outdatedServers",
  "foldPulse",
  "isPulseRecordKind",
  "isPulseV2RecordKind",
  "readPulseSnapshot",
  "refreshPulse",
  "requirePulseViewOperations",
  ...PAGE_TEXT,
];
const PULSE_HOST = [
  "alive",
  "pulseCommand",
  "pulseCommandTimeoutMs",
  "pulseCommandWindowMs",
  "pulseCommandDefaultsMs",
];
const BOARD = [
  "BOARD_COLUMNS",
  "COLUMN_DOING",
  "COLUMN_DONE",
  "COLUMN_INBOX",
  "COLUMN_TODO",
  "COLUMN_WAITING",
  "MARK_CONFLICT",
  "MARK_LOOKS_DONE",
  "boardFamilyNames",
  "boardItemKey",
  "boardNoteName",
  "buildBoard",
  "chooseBoardFamilyNames",
  "columnLabel",
  "entryTaking",
  "isBoardNoteName",
  "isProjectPageFileName",
  "projectPageName",
];
const RULES = ["PERSON_FACETS", "foldRuleSubjects", "heldBackFromAboutMe"];
const TOPIC_PAGE = [
  "heldRecordCounts",
  "heldRecordIds",
  "renderedTopics",
  "topicArchivePath",
  "topicFolders",
  "topicPagePath",
];
const TOPICS = [
  ...TOPIC_PAGE,
  "foldTopics",
  "topicCandidates",
  "decisionEventTitle",
  "decisionTitlesOfCatchUp",
  "isDecisionEvent",
  "withHeldDecisions",
  "isTopicRecordKind",
  "topicBodyRejection",
  "projectHubNames",
  "claimSettled",
  "foldViewWriter",
  "releaseIfRequested",
  "renderLockTarget",
];
const ROLE = ["appendSetting", "assertClockShape", "readViewWriter"];
const PASS = [
  "pulse",
  "pulse.launch",
  "pulse.launch.o2bCommand",
  "pulse.launch.spawnSelfDetached",
  "pulse.host",
  ...PULSE_HOST.map((m) => `pulse.host.${m}`),
  ...PULSE.map((m) => `pulse.${m}`),
  "board",
  ...BOARD.map((m) => `board.${m}`),
  "rules",
  ...RULES.map((m) => `rules.${m}`),
  "topics",
  ...TOPICS.map((m) => `topics.${m}`),
];
const AUTO = [
  ...PASS,
  "host",
  ...["deviceId", "vault", "agent", "viewTarget", "viewTargetHost"].map((m) => `host.${m}`),
  "host.viewTargetHost.configuredViewTargetDir",
  "host.viewTargetHost.platform",
  "steps",
  "steps.importLateWrites",
  "steps.collectGarbage",
  ...["minBudgetMs", "pageExists", "refresh"].map((m) => `boardPage.${m}`),
];
const DREAM = [...AUTO, "rules.holdBackMisfiled", "rules.writeRuleSummary"];
const FOLDER = ["vault", "viewTarget"];
const PAGE = ["servedAddress", "outdatedServers"];

/** `ports` without the member `path` names (`record`, `record.member` and so on down). */
function without(ports: Loose, path: string): Loose {
  const [record, ...rest] = path.split(".") as [string, ...string[]];
  const left = rest.length === 0 ? undefined : without(ports[record] as Loose, rest.join("."));
  return { ...ports, [record]: left };
}

interface Entry {
  readonly ports: Loose;
  readonly members: ReadonlyArray<string>;
  readonly run: (ports: Loose) => unknown;
}

const ENTRIES: Record<string, Entry> = {
  runViewPass: {
    ports: PORTS,
    members: PASS,
    run: (p) => runViewPass(UNREAD, { ...p, target: env.view, vault: null, agent: "t" } as never),
  },
  runAutoViewPass: {
    ports: PORTS,
    members: AUTO,
    run: (p) => runAutoViewPass({ ...p, trigger: "dream" } as never),
  },
  viewDreamPassStep: {
    ports: PORTS,
    members: DREAM,
    run: (p) => viewDreamPassStep(p as never, p["boardPage"] as never),
  },
  withViewPass: {
    ports: PORTS,
    members: DREAM,
    run: (p) =>
      withViewPass(
        {} as DreamRunSummary,
        {} as DreamOptions,
        undefined,
        p as never,
        p["boardPage"] as never,
      ),
  },
  runTopicShowWithPage: {
    ports: SHOW as unknown as Loose,
    members: [...TOPIC_PAGE, "runTopicShow"],
    run: (p) => runTopicShowWithPage({ topic: "none" } as never, {}, p as never),
  },
  keptLargeEdit: {
    ports: VIEW_PORTS.topics as unknown as Loose,
    members: ["topicBodyRejection"],
    run: (p) => keptLargeEdit(UNREAD, "about-me.md", p as never),
  },
  applyLargeEdit: {
    ports: VIEW_PORTS.topics as unknown as Loose,
    members: ["renderLockTarget", "topicBodyRejection"],
    run: (p) =>
      applyLargeEdit(UNREAD, "about-me.md", "id", p as never, { agent: "t", vault: null }),
  },
  claimViewWriter: {
    ports: { role: VIEW_WRITER_ROLE },
    members: ["role", ...ROLE.map((m) => `role.${m}`)],
    run: (p) => claimViewWriter(UNREAD, { ...p, agent: "t" } as never),
  },
  requestViewWriter: {
    ports: { role: VIEW_WRITER_ROLE },
    members: ["role", ...ROLE.map((m) => `role.${m}`)],
    run: (p) => requestViewWriter(UNREAD, { ...p, agent: "t", force: false } as never),
  },
  pulsePageFile: {
    ports: PULSE_PAGE_PORTS as unknown as Loose,
    members: FOLDER,
    run: (p) => pulsePageFile(UNREAD, p as never),
  },
  pulsePageLocation: {
    ports: PULSE_PAGE_PORTS as unknown as Loose,
    members: FOLDER,
    run: (p) => pulsePageLocation(UNREAD, p as never),
  },
  refreshPulsePage: {
    ports: PULSE_PAGE_PORTS as unknown as Loose,
    members: [...PAGE, ...FOLDER, ...PAGE_TEXT],
    // Not the writer: the early return comes after the check.
    run: (p) => refreshPulsePage(UNREAD, { viewWriter: false, current: () => null }, p as never),
  },
  renderPulsePage: {
    ports: PULSE_PAGE_PORTS as unknown as Loose,
    members: PAGE_TEXT,
    run: (p) => renderPulsePage({} as never, p as never),
  },
  passPulsePage: {
    ports: PULSE_PAGE_PORTS as unknown as Loose,
    members: [...PAGE, ...PAGE_TEXT],
    run: (p) =>
      passPulsePage(UNREAD, env.view, null as never, new Map() as never, () => null, p as never),
  },
};

for (const [entry, { ports, members, run }] of Object.entries(ENTRIES)) {
  test.each(members.map((m) => [m]))(`${entry} without %s is refused by name`, (path) => {
    const before = tree(env.parent);
    let refused: unknown;
    try {
      run(without(ports, path));
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(TypeError);
    expect((refused as Error).message).toStartWith(entry);
    expect(isMissingOperation(refused)).toBe(true);
    const records = ["pulse", "board", "rules", "topics", "role", "host", "steps"];
    // The host record is asked for its members, so its first one is named.
    const absent = records.includes(path)
      ? "operations from the caller"
      : path === "pulse.host"
        ? "alive"
        : path.split(".").at(-1)!;
    expect((refused as Error).message).toContain(absent);
    expect(tree(env.parent)).toEqual(before);
  });
}
