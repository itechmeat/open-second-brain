/**
 * The cards of the task board that follow the work of sessions: what a
 * worker does with the event of a session after its capture (change board-observed-work).
 * The board looks at the sessions of this device and is handed all it may
 * read of a transcript, of git and of the capture boundary.
 *
 * Only a worker calls this, because a look can take as long as git needs. It
 * never makes a captured event wait: what goes wrong is one audit line, written
 * here or by the worker, and the next event looks again.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";

import type {
  ObservedContext,
  ObservedEvent,
  ObservedSettings,
  ShownLines,
} from "../../src/core/board/index.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { defaultConfigPath, discoverConfig, resolveAgentName } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import type { StoreOnlyMode } from "../../src/core/store/store-only.ts";
import { auditCapture } from "./capture-audit.ts";
import type { HookTarget } from "./hook-vault.ts";

type SessionsDoor = typeof import("../../src/core/brain/sessions/index.ts");

/** Whether `transcript` is of a host that marks what a person typed. One that is not there yet may be. */
function mayShowRequests(
  transcript: string,
  { detectAdapterFromHead, readSessionDetectHead }: SessionsDoor,
): boolean {
  if (!existsSync(transcript)) return true;
  const adapter = detectAdapterFromHead(readSessionDetectHead(transcript));
  return adapter === null || adapter.readOn !== undefined;
}

/** The settings of a session cannot be read, so nobody can say which of its messages may be. */
class SettingsUnreadableError extends Error {
  override readonly name = "SettingsUnreadableError";
}

/** Whether the brain of `vault` is the store because no `Brain` folder is there. */
const lacksTree = (mode: StoreOnlyMode): boolean => mode.reason === "no-legacy-tree";

/**
 * The boundary takes a config, a vault or a settings file that is not there
 * for one without exclusions. Of a session looked at days later that says
 * nothing, unless it was captured without them: they were there then, and what
 * they excluded is not known any more.
 */
function requireReadable(
  settings: ObservedSettings,
  modeOf: (settings: ObservedSettings) => StoreOnlyMode,
  readSettings: () => void,
): void {
  try {
    const hasConfig = discoverConfig(settings.config).exists || settings.noConfig === true;
    const hasTree = settings.noTree === true || !lacksTree(modeOf(settings));
    readSettings();
    if (hasConfig && hasTree) return;
  } catch {
    // Which of them cannot be read, and why, is for the doctor to say.
  }
  throw new SettingsUnreadableError();
}

/** What the worker can spare for a look. */
type LookLimits = Pick<ObservedContext, "gitBudgetMs">;

/** Bring the cards of this device in line after `event` was captured in `target`. */
export async function observeAfter(
  event: ObservedEvent,
  target: HookTarget,
  limits: LookLimits = {},
): Promise<void> {
  const failed = await observe(event, target, limits);
  if (failed.length > 0) auditCapture("observed_work_failed", { errors: failed });
}

/** Returns why sessions were not looked at, each as a code or the name of an error. */
async function observe(
  event: ObservedEvent,
  target: HookTarget,
  limits: LookLimits,
): Promise<string[]> {
  const configPath = defaultConfigPath();
  const [board, install, maintenance, history, rules, sessions, { storeOnlyMode }] =
    await Promise.all([
      import("../../src/core/board/index.ts"),
      import("../../src/core/install/index.ts"),
      import("../../src/core/maintenance/index.ts"),
      import("../../src/core/project-history/index.ts"),
      import("../../src/core/rules/index.ts"),
      import("../../src/core/brain/sessions/index.ts"),
      import("../../src/core/store/store-only.ts"),
    ]);
  const { readOn, readTurnAt } = sessions.getAdapter("claude");
  if (readOn === undefined || readTurnAt === undefined) return [];
  const { observeWork } = await board.openBoard().observed();
  const { BOARD_HOST } = await install.openInstall().boardHost();
  const { boardStoreSource } = await maintenance.openMaintenance().boardStore();
  const { readWorkCheckout, commitsSince, uncommittedPaths } = await history
    .openProjectHistory()
    .repository();
  const { buildCaptureBoundary } = await rules.openRules().groups("capture");
  const modeOf = ({ vault, config }: ObservedSettings): StoreOnlyMode =>
    storeOnlyMode({ vault, configPath: config });
  /** One answer for each vault and configuration: the sessions of a device share few. */
  const shown = new Map<string, Promise<ShownLines>>();
  const shownUnder = async (settings: ObservedSettings): Promise<ShownLines> => {
    const { vault, config } = settings;
    const policy = openPolicy({ vault, configPath: config });
    try {
      const rulePolicy = await policy.rulePolicy();
      const { brainConfigExists } = await policy.upkeepSettings();
      requireReadable(settings, modeOf, () => {
        // One that came since the capture is read, as any other.
        if (settings.noSettings === true && !brainConfigExists(vault, config)) return;
        rulePolicy.loadBrainConfigDetailedAt(vault, config);
      });
      const boundary = buildCaptureBoundary(
        vault,
        { platformDirsEnv: processDirsEnv(), policy: rulePolicy, localConfigPath: config },
        config,
      );
      if (boundary.closed) throw new SettingsUnreadableError();
      return (turn) => sessions.shownLines(turn, (text) => boundary.suppressMessage(text));
    } finally {
      policy.close();
    }
  };
  const hasSettings = async ({ vault, config }: ObservedSettings): Promise<boolean> => {
    const policy = openPolicy({ vault, configPath: config });
    try {
      return (await policy.upkeepSettings()).brainConfigExists(vault, config);
    } finally {
      policy.close();
    }
  };
  const own: ObservedSettings = { vault: target.vault, config: configPath };
  const settings: ObservedSettings = {
    ...own,
    ...(target.hasVault ? {} : { standIn: true }),
    ...(target.config?.exists === false ? { noConfig: true } : {}),
    ...(lacksTree(modeOf(own)) ? { noTree: true } : {}),
    ...((await hasSettings(own)) ? {} : { noSettings: true }),
  };
  const context: ObservedContext = {
    ...limits,
    agent: resolveAgentName(),
    now: new Date(),
    homeDir: homedir(),
    source: await boardStoreSource(configPath),
    boardHost: BOARD_HOST,
    settings,
    host: {
      readTranscript: readOn,
      readTurnAt,
      shownLines: (settings) => {
        const key = JSON.stringify(settings);
        const known = shown.get(key) ?? shownUnder(settings);
        shown.set(key, known);
        return known;
      },
      hideSecrets: sessions.shownText,
      git: { readWorkCheckout, commitsSince, uncommittedPaths },
    },
  };
  const { failed } = await observeWork(
    target.hasVault ? target.vault : null,
    mayShowRequests(event.transcript, sessions) ? event : null,
    context,
  );
  return failed.map(({ reason }) => reason);
}
