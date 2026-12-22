/**
 * An operation a caller left out is refused by name at the entry, before
 * the store or the view folder is read or written: one row for each entry
 * and each member its run needs. The store of these runs answers no read,
 * so a check that came after the first one would fail with another error.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { DreamOptions, DreamRunSummary } from "../../../src/core/dream/dream-types.ts";
import type { StoreHandle } from "../../../src/core/store/store-open.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { viewDreamPassStep, withViewPass } from "../../../src/core/view/dream-view-step.ts";
import { isMissingOperation } from "../../../src/core/view/ports.ts";
import {
  passPulsePage,
  pulsePageFile,
  pulsePageLocation,
  refreshPulsePage,
} from "../../../src/core/view/pulse-page.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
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

const PORTS: Loose = { ...VIEW_PORTS, boardPage: STEP };

const PULSE = ["renderPage", "refreshPage", "servedAddress", "outdatedServers"];
const RULES = ["PERSON_FACETS", "foldRuleSubjects", "heldBackFromAboutMe"];
const PASS = [
  "pulse",
  "pulse.launch",
  "pulse.launch.o2bCommand",
  "pulse.launch.spawnSelfDetached",
  ...PULSE.map((m) => `pulse.${m}`),
  "rules",
  ...RULES.map((m) => `rules.${m}`),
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
    members: [...PAGE, ...FOLDER],
    // Not the writer: the early return comes after the check.
    run: (p) => refreshPulsePage(UNREAD, { viewWriter: false, current: () => null }, p as never),
  },
  passPulsePage: {
    ports: PULSE_PAGE_PORTS as unknown as Loose,
    members: PAGE,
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
    const records = ["pulse", "rules", "host", "steps"];
    const absent = records.includes(path)
      ? path === "pulse"
        ? "pulse view operations"
        : "operations from the caller"
      : path.split(".").at(-1)!;
    expect((refused as Error).message).toContain(absent);
    expect(tree(env.parent)).toEqual(before);
  });
}
