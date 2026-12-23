/**
 * A caller that leaves out an operation the pulse board needs is refused by
 * the name of the member, before anything is read, written or started
 * (change pulse-board-door, design Decision 5).
 *
 * Every other member of the table is a tripwire that throws when it is
 * called, and the store is one that throws when it is looked at, so a
 * refusal that comes after any use of either fails with the tripwire's
 * error and not with the name of the member.
 */
import { describe, expect, test } from "bun:test";

import type { SessionHost } from "../../../src/core/paths/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import {
  pulseWatchStatus,
  runWatchTick,
  spawnPulseWatch,
  startPulseWatch,
} from "../../../src/core/pages/pulse/watch.ts";
import {
  askVerdictConfig,
  askVerdictMode,
  askVerdictRequest,
  runAskVerdict,
} from "../../../src/core/pulse/ask-verdict.ts";
import {
  openPulseStore,
  pulseRead,
  pulseRenumberDisplaced,
  pulseSessionEnd,
  pulseWrite,
  writeBoard,
  type PulseCaller,
} from "../../../src/core/pulse/handler.ts";
import {
  pulseEarlierProjectOf,
  pulseFolderKeyOf,
  pulseGroupOf,
  pulseProjectAt,
  pulseProjectOf,
} from "../../../src/core/pulse/identity.ts";
import { movePulseItem } from "../../../src/core/pulse/move.ts";
import { serverProjectName } from "../../../src/core/pulse/outdated-facts.ts";
import { countOutdatedServers } from "../../../src/core/pulse/outdated-marks.ts";
import {
  clearPulseProjectName,
  writePulseProjectName,
} from "../../../src/core/pulse/project-names.ts";
import {
  clearPulseProjectOrder,
  writePulseProjectOrder,
} from "../../../src/core/pulse/project-order.ts";
import { readCallerTranscript } from "../../../src/core/pulse/rename.ts";
import { pulseMarkSeen } from "../../../src/core/pulse/seen.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { pulseViewWriterRole, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { PULSE_QUOTES } from "../../helpers/pulse-quotes.ts";
import { runPulseDispatcher, testPulseCommand } from "../../../src/core/pulse/trigger-run.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import type { StoreHandle } from "../../../src/core/store/store-open.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { runViewPass } from "../../../src/core/view/render.ts";

const CONFIG = "/a/config/that/is/never/read.yaml";

const tripwire = (name: string) => () => {
  throw new Error(`${name} was used before the refusal`);
};

/** A store whose every property throws. */
const STORE = new Proxy({} as StoreHandle, {
  get: (_target, property) => tripwire(`the store's ${String(property)}`)(),
});

/** A record of tripwires, without the member at `gone` (`launch.o2bCommand` names a nested one). */
type Shape = { readonly [member: string]: Shape | "function" | { readonly value: unknown } };

function record(shape: Shape, gone: string): Record<string, unknown> {
  const [head, ...rest] = gone.split(".");
  const out: Record<string, unknown> = {};
  for (const [member, kind] of Object.entries(shape)) {
    if (member === head && rest.length === 0) continue;
    if (kind === "function") out[member] = tripwire(member);
    else if ("value" in kind && typeof kind.value !== "string") out[member] = kind.value;
    else out[member] = record(kind as Shape, member === head ? rest.join(".") : "");
  }
  return out;
}

const HOST: Shape = {
  env: "function",
  homeDir: "function",
  tempRoots: "function",
  agentName: "function",
  deviceId: "function",
  config: "function",
  pulseCommand: "function",
  pulseCommandTimeoutMs: "function",
  pulseCommandWindowMs: "function",
  pulseCommandDefaultsMs: { value: { timeout: 1, window: 1 } },
  repositoryRoot: "function",
  repositoryRootNameBefore: "function",
  claudeSessionRoots: "function",
  alive: "function",
};
const VIEW: Shape = {
  renderPage: "function",
  refreshPage: "function",
  viewWriterOf: "function",
  pageFile: "function",
  pageLocation: "function",
  launch: { o2bCommand: "function", spawnSelfDetached: "function" },
  servedAddress: "function",
  outdatedServers: "function",
  boardPage: { load: "function" },
  host: HOST,
};
const SETTINGS: Shape = {
  setBrainSetting: "function",
  unsetBrainSetting: "function",
  writeStoreSettingEntries: "function",
  storeSettingEntriesPrivate: "function",
  BrainSettingError: { value: Error },
};
const DISPATCHER: Shape = {
  pid: { value: 1 },
  alive: "function",
  startIdentity: "function",
  liveness: "function",
  onStop: "function",
  runCommand: "function",
  stopCommandTree: "function",
};
const MODEL: Shape = {
  PULSE_ASK_LIMITS: { answerClipChars: { value: 10 }, promptClipChars: { value: 10 } },
  PULSE_ASK_QUESTIONS: { waitId: { value: true }, wait: "function" },
  decisionModelModeFor: "function",
  mayStartRequest: "function",
  runDecision: "function",
  appliedThreshold: "function",
  discoverConfig: "function",
  resolveDecisionModelConfig: "function",
  decisionThresholdsPath: "function",
};

const ASK_LIMITS = [
  "PULSE_ASK_LIMITS",
  "PULSE_ASK_LIMITS.answerClipChars",
  "PULSE_ASK_LIMITS.promptClipChars",
];
/** What a request carries for the model beside its texts. */
const ASK_INPUT: Shape = {
  protectToOwner: "function",
  env: { value: {} },
  resolveSecret: "function",
};
const SESSION_HOST: Shape = { detectAdapterFromHead: "function" };
const SESSIONS = record(SESSION_HOST, "") as unknown as SessionHost;
const QUOTE_SHAPE: Shape = {
  readSessionTurns: "function",
  locateQuote: "function",
  checkTurnsQuote: "function",
};
const QUOTES = record(QUOTE_SHAPE, "") as unknown as typeof PULSE_QUOTES;
const { readSessionTurns } = PULSE_QUOTES;

const REFRESH = [
  "renderPage",
  "refreshPage",
  "viewWriterOf",
  "launch",
  "launch.o2bCommand",
  "launch.spawnSelfDetached",
  "host",
  "host.alive",
  "host.pulseCommand",
  "host.pulseCommandTimeoutMs",
  "host.pulseCommandWindowMs",
  "host.pulseCommandDefaultsMs",
];
const PLACE = ["homeDir", "tempRoots", "repositoryRoot", "repositoryRootNameBefore"];
const inHost = (members: ReadonlyArray<string>): string[] => members.map((m) => `host.${m}`);
const COMMAND_SETTINGS = [
  "pulseCommand",
  "pulseCommandTimeoutMs",
  "pulseCommandWindowMs",
  "pulseCommandDefaultsMs",
];
const NAME_SETTINGS = [
  "writeStoreSettingEntries",
  "storeSettingEntriesPrivate",
  "BrainSettingError",
];

const caller: PulseCaller = { project: null, agent: "a", session: "s", authority: "human" };

/** One entry of the board: what it is called with, and the members its run needs. */
interface Entry {
  readonly shape: Shape;
  readonly members: ReadonlyArray<string>;
  // The record lacks a member on purpose, which no type of the board allows.
  readonly run: (ops: never) => unknown;
}

const owner = (settings: never) => ({ vault: null, configPath: CONFIG, agent: "o", settings });

const ENTRIES: Readonly<Record<string, Entry>> = {
  refreshPulse: {
    shape: VIEW,
    members: REFRESH,
    run: (view) => refreshPulse(STORE, { now: () => 0, view }),
  },
  pulseRead: {
    shape: VIEW,
    members: [...REFRESH, "host.deviceId"],
    run: (view) => pulseRead({ view, caller, configPath: CONFIG }, {}),
  },
  pulseWrite: {
    shape: VIEW,
    members: [...REFRESH, ...inHost(["env", "agentName", "deviceId"])],
    run: (view) => pulseWrite({ view, caller, configPath: CONFIG }, {}),
  },
  writeBoard: {
    shape: VIEW,
    members: [...REFRESH, "host.agentName"],
    run: (view) => writeBoard({ view, caller, configPath: CONFIG }, {}, STORE),
  },
  pulseSessionEnd: {
    shape: VIEW,
    members: [...REFRESH, ...inHost(["env", "agentName", "deviceId"])],
    run: (view) =>
      pulseSessionEnd({ view, caller: { ...caller, session: null }, configPath: CONFIG }),
  },
  pulseSessionBlock: {
    shape: VIEW,
    members: [...REFRESH, ...inHost(["deviceId", ...PLACE])],
    run: (view) =>
      pulseSessionBlock({ view, vault: null, workspaceDir: null, webAddress: () => null }),
  },
  "pulseSessionBlock without its reader": {
    shape: { webAddress: "function" },
    members: ["webAddress"],
    run: (input) =>
      pulseSessionBlock({
        vault: null,
        workspaceDir: null,
        view: record(VIEW, "") as never,
        ...(input as object),
      } as never),
  },
  movePulseItem: {
    shape: VIEW,
    members: REFRESH,
    run: (view) => movePulseItem(STORE, "a1", "outside", { view, agent: "o", configPath: CONFIG }),
  },
  pulseMarkSeen: {
    shape: VIEW,
    members: [...REFRESH, "host.agentName"],
    run: (view) => pulseMarkSeen(STORE, { view, agent: "o", configPath: CONFIG }, {} as never),
  },
  runWatchTick: {
    shape: VIEW,
    members: [...REFRESH, "pageFile", "host.agentName", "host.deviceId"],
    run: (view) => runWatchTick(STORE, { view, now: () => 0, configPath: CONFIG }),
  },
  startPulseWatch: {
    shape: VIEW,
    members: [
      ...REFRESH,
      "pageFile",
      "pageLocation",
      ...inHost(["agentName", "deviceId", ...PLACE]),
    ],
    run: (view) => startPulseWatch(STORE, { view, configPath: CONFIG }),
  },
  spawnPulseWatch: {
    shape: VIEW["launch"] as Shape,
    members: ["o2bCommand", "spawnSelfDetached"],
    run: (launch) => spawnPulseWatch(STORE, CONFIG, launch),
  },
  runViewPass: {
    shape: VIEW,
    members: [...REFRESH, "servedAddress", "outdatedServers"],
    run: (pulse) => runViewPass(STORE, { target: null, vault: null, agent: "a", pulse }),
  },
  runAutoViewPass: {
    shape: VIEW,
    members: [...REFRESH, "servedAddress", "outdatedServers"],
    run: (pulse) => runAutoViewPass({ trigger: "session-start", pulse, configPath: CONFIG }),
  },
  openPulseStore: {
    shape: HOST,
    members: ["deviceId"],
    run: (host) => openPulseStore(CONFIG, host),
  },
  pulseRenumberDisplaced: {
    shape: HOST,
    members: ["agentName", "deviceId"],
    run: (host) => pulseRenumberDisplaced(STORE, CONFIG, null, host),
  },
  "pulseWrite of a relayed name": {
    shape: SETTINGS,
    members: NAME_SETTINGS,
    run: (settings) =>
      pulseWrite(
        { view: record(VIEW, "") as never, caller, configPath: CONFIG, settings },
        { changes: [{ action: "name", name: "Notes" }] },
      ),
  },
  "pulseWrite of a relayed word": {
    shape: QUOTE_SHAPE,
    members: ["locateQuote", "checkTurnsQuote"],
    run: (quotes) =>
      pulseWrite(
        {
          view: record(VIEW, "") as never,
          caller: { ...caller, transcript: { adapter: "claude", turns: [] } },
          configPath: CONFIG,
          quotes,
        },
        { changes: [{ action: "rename", letters: "fx", quote: "rename it to fx" }] },
      ),
  },
  pulseViewWriterRole: {
    shape: VIEW,
    members: ["viewWriterOf"],
    run: (view) => pulseViewWriterRole(STORE, view),
  },
  pulseWatchStatus: {
    shape: VIEW,
    members: ["viewWriterOf"],
    run: (view) => pulseWatchStatus(STORE, CONFIG, view),
  },
  writePulseProjectName: {
    shape: SETTINGS,
    members: NAME_SETTINGS,
    run: (settings) => writePulseProjectName(STORE, "notes", "", owner(settings)),
  },
  clearPulseProjectName: {
    shape: SETTINGS,
    members: NAME_SETTINGS,
    run: (settings) => clearPulseProjectName(STORE, "notes", owner(settings)),
  },
  writePulseProjectOrder: {
    shape: SETTINGS,
    members: ["setBrainSetting"],
    run: (settings) => writePulseProjectOrder(STORE, [], owner(settings)),
  },
  clearPulseProjectOrder: {
    shape: SETTINGS,
    members: ["unsetBrainSetting"],
    run: (settings) => clearPulseProjectOrder(STORE, owner(settings)),
  },
  "runPulseDispatcher, its process": {
    shape: DISPATCHER,
    members: Object.keys(DISPATCHER),
    run: (host) =>
      runPulseDispatcher(STORE, { now: () => 0, host, settings: record(HOST, "") as never }),
  },
  "runPulseDispatcher, its settings": {
    shape: HOST,
    members: COMMAND_SETTINGS,
    run: (settings) =>
      runPulseDispatcher(STORE, {
        now: () => 0,
        host: record(DISPATCHER, "") as never,
        settings,
      }),
  },
  "testPulseCommand, its process": {
    shape: DISPATCHER,
    members: ["runCommand"],
    run: (host) => testPulseCommand(null, CONFIG, host, record(HOST, "") as never),
  },
  "testPulseCommand, its settings": {
    shape: HOST,
    members: COMMAND_SETTINGS,
    run: (settings) => testPulseCommand(null, CONFIG, record(DISPATCHER, "") as never, settings),
  },
  "readCallerTranscript, its host": {
    shape: HOST,
    members: ["config", "claudeSessionRoots"],
    run: (host) =>
      readCallerTranscript({
        env: {},
        harness: null,
        home: "/home",
        sessions: SESSIONS,
        quotes: QUOTES,
        host,
      }),
  },
  "readCallerTranscript, its input": {
    shape: {
      env: { value: {} },
      home: { value: 1 },
      sessions: SESSION_HOST,
      quotes: { readSessionTurns: "function" },
    },
    members: ["env", "home", "sessions.detectAdapterFromHead", "quotes.readSessionTurns"],
    run: (input) =>
      readCallerTranscript({
        harness: null,
        host: record(HOST, ""),
        ...(input as object),
      } as never),
  },
  countOutdatedServers: {
    shape: {
      user: { value: { home: "", account: null } },
      alive: "function",
      identity: "function",
      processFacts: "function",
    },
    members: ["user", "alive", "identity", "processFacts"],
    run: (options) => countOutdatedServers(STORE, 0, options),
  },
  serverProjectName: {
    shape: HOST,
    members: PLACE,
    run: (host) => serverProjectName(null, null, "", host),
  },
  pulseProjectAt: {
    shape: HOST,
    members: PLACE,
    run: (host) => pulseProjectAt(null, null, host),
  },
  pulseProjectOf: {
    shape: HOST,
    members: PLACE,
    run: (host) => pulseProjectOf(null, null, host),
  },
  pulseGroupOf: {
    shape: HOST,
    members: PLACE,
    run: (host) => pulseGroupOf(null, null, host),
  },
  pulseEarlierProjectOf: {
    shape: HOST,
    members: PLACE,
    run: (host) => pulseEarlierProjectOf(null, null, host),
  },
  pulseFolderKeyOf: {
    shape: HOST,
    members: ["repositoryRootNameBefore"],
    run: (host) => pulseFolderKeyOf(null, null, host),
  },
  askVerdictRequest: {
    shape: MODEL,
    members: ASK_LIMITS,
    run: (model) =>
      askVerdictRequest(model, "", null, restrictToOwner, {}, tripwire("resolveSecret")),
  },
  "askVerdictRequest, its input": {
    shape: ASK_INPUT,
    members: Object.keys(ASK_INPUT),
    run: (input: Readonly<Record<string, unknown>>) =>
      askVerdictRequest(
        record(MODEL, "") as never,
        "",
        null,
        input["protectToOwner"] as never,
        input["env"] as never,
        input["resolveSecret"] as never,
      ),
  },
  "runAskVerdict, its input": {
    shape: ASK_INPUT,
    members: Object.keys(ASK_INPUT),
    run: (input: Readonly<Record<string, unknown>>) =>
      runAskVerdict(record(MODEL, "") as never, null, {
        closing: "a line",
        prompt: null,
        remainingMs: 1000,
        ...input,
      } as never),
  },
  askVerdictMode: {
    shape: MODEL,
    members: ["decisionModelModeFor"],
    run: (model) => askVerdictMode(model, null),
  },
  runAskVerdict: {
    shape: MODEL,
    members: [
      ...ASK_LIMITS,
      "PULSE_ASK_QUESTIONS",
      "PULSE_ASK_QUESTIONS.waitId",
      "PULSE_ASK_QUESTIONS.wait",
      "appliedThreshold",
      "decisionModelModeFor",
      "mayStartRequest",
      "runDecision",
    ],
    run: (model) => runAskVerdict(model, null, record(ASK_INPUT, "") as never),
  },
  askVerdictConfig: {
    shape: MODEL,
    members: ["discoverConfig", "resolveDecisionModelConfig", "decisionThresholdsPath"],
    run: (model) =>
      askVerdictConfig(model, CONFIG, null, restrictToOwner, null, {}, tripwire("resolveSecret")),
  },
};

/** What `run` throws, or rejects with; `null` when it answers. */
async function failureOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
    return null;
  } catch (err) {
    return err;
  }
}

describe("a missing member is refused by name before anything else", () => {
  for (const [name, entry] of Object.entries(ENTRIES)) {
    for (const member of entry.members) {
      test(`${name} without ${member}`, async () => {
        const failure = await failureOf(() => entry.run(record(entry.shape, member) as never));
        expect(failure).toBeInstanceOf(MissingOperationError);
        // A record that is missing as a whole is named by its first member or by its kind.
        const last = member.split(".").at(-1)!;
        const whole = last === "launch" ? "launch operations" : last === "host" ? "alive" : last;
        expect((failure as Error).message).toContain(whole);
      });
    }
  }
});

describe("a member that refuses inside a run", () => {
  const missing = () => {
    throw new MissingOperationError("inner needs a member");
  };
  const failing = () => {
    throw new Error("cannot be read");
  };
  const host = (over: object) => ({ ...record(HOST, ""), ...over }) as never;
  const model = (over: object) => ({ ...record(MODEL, ""), ...over }) as never;

  test("reaches the caller of the session logs, while an unreadable config is no extra folder", async () => {
    const read = (config: () => never) =>
      readCallerTranscript({
        env: { CLAUDE_CODE_SESSION_ID: "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f" },
        harness: "claude-code",
        home: "/home",
        sessions: SESSIONS,
        quotes: QUOTES,
        host: host({ config, claudeSessionRoots: async () => [] }),
      });
    expect(await failureOf(() => read(missing))).toBeInstanceOf(MissingOperationError);
    expect(await read(failing)).toBeNull();
  });

  test("reaches the caller of a transcript, while an unreadable one is none", async () => {
    const read = (detectAdapterFromHead: () => never) => () =>
      readSessionTurns(import.meta.path, { detectAdapterFromHead } as unknown as SessionHost);
    expect(await failureOf(read(missing))).toBeInstanceOf(MissingOperationError);
    expect(
      await failureOf(() => readSessionTurns(import.meta.path, {} as SessionHost)),
    ).toBeInstanceOf(MissingOperationError);
    expect(await read(failing)()).toBeNull();
  });

  test("reaches the caller of the model's configuration, while an unreadable one is no model", async () => {
    const config = (discoverConfig: () => never) => () =>
      askVerdictConfig(
        model({ discoverConfig }),
        CONFIG,
        null,
        restrictToOwner,
        null,
        {},
        tripwire("resolveSecret"),
      );
    expect(await failureOf(config(missing))).toBeInstanceOf(MissingOperationError);
    expect(config(failing)()).toBeNull();
  });

  test("reaches the caller of a verdict, while a failing model gives none", async () => {
    const verdict = (runDecision: () => never) => () =>
      runAskVerdict(
        model({ runDecision, decisionModelModeFor: () => "enforce", mayStartRequest: () => true }),
        { hookBudgetMs: 1000 } as never,
        {
          ...record(ASK_INPUT, ""),
          closing: "a line",
          prompt: null,
          remainingMs: 1000,
        } as never,
      );
    expect(await failureOf(verdict(missing))).toBeInstanceOf(MissingOperationError);
    expect(await verdict(failing)()).toBeNull();
  });

  test("reaches the caller of a folder's project, while an unreadable one names none", async () => {
    const name = (homeDir: () => never) => () =>
      serverProjectName(import.meta.dir, null, "", host({ homeDir }));
    expect(await failureOf(name(missing))).toBeInstanceOf(MissingOperationError);
    expect(name(failing)()).toBeNull();
  });
});
