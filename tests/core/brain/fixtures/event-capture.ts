/**
 * One session event captured the way the outbox captures it: with the id,
 * the time and the transcript size of its entry. For the tests of
 * `session-lifecycle.ts` that repeat, refuse or reorder events, on a
 * machine whose brain is the store and on one with a vault.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  captureSessionLifecycleEvent,
  type CaptureSessionLifecycleOptions,
  type CaptureSessionLifecycleResult,
} from "../../../../src/core/brain/session-lifecycle.ts";
import type { BrainLogEntry } from "../../../../src/core/brain/log.ts";
import { readDeviceId } from "../../../../src/core/config.ts";
import { processDirsEnv, restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { readLogEvents } from "../../../../src/core/store/read/log-events.ts";
import { readSignals } from "../../../../src/core/store/read/signals.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { searchOperations, stampReads } from "../../../helpers/search-ports.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";

export const MACHINES = {
  store: (): StoreEnv => makeStoreEnv("o2b-event-store-", { legacyTree: false }),
  vault: (): StoreEnv => makeStoreEnv("o2b-event-vault-", { dualWrite: false }),
} as const;

export type EventOptions = Partial<CaptureSessionLifecycleOptions>;

/** Capture `payload` on `env`; `more` holds what the outbox adds. */
export function capture(
  env: StoreEnv,
  payload: Readonly<Record<string, unknown>>,
  more: EventOptions = {},
): Promise<CaptureSessionLifecycleResult> {
  return captureSessionLifecycleEvent(env.vault, payload, {
    searchOperations,
    stampReads,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readDeviceId,
    protectToOwner: restrictToOwner,
    configPath: env.configPath,
    env: process.env,
    agent: "tester",
    ...more,
  });
}

const ANY_DAY = { from: "2026-01-01", to: "2099-12-31" };

/** Every log event of `kind` (default: the lifecycle lines), oldest first. */
export function logLines(env: StoreEnv, kind = "session-lifecycle"): BrainLogEntry[] {
  const { vault, configPath } = env;
  return readLogEvents(ANY_DAY, { vault, configPath }).filter((event) => event.eventType === kind);
}

/** The lifecycle lines as `event id: event`, a line without an id as `-`. */
export const lineIds = (env: StoreEnv): string[] =>
  logLines(env).map(({ body }) => `${body["event_id"] ?? "-"}: ${body["event"]}`);

/** Topic, principle and state of every signal, waiting ones included. */
export const signals = (env: StoreEnv): string[] =>
  readSignals({ vault: env.vault, configPath: env.configPath }, { states: "all" })
    .map(({ frontmatter, state }) => `${frontmatter["topic"]} ${frontmatter["principle"]} ${state}`)
    .toSorted();

/** A Claude Code transcript with these turns of the person; its path. */
export function transcript(env: StoreEnv, name: string, texts: ReadonlyArray<string>): string {
  const path = join(env.parent, `${name}.jsonl`);
  const lines = texts.map((text, i) =>
    JSON.stringify({
      parentUuid: i === 0 ? null : `u-${i - 1}`,
      sessionId: name,
      entrypoint: "cli",
      type: "user",
      uuid: `u-${i}`,
      timestamp: "2026-10-14T10:00:00Z",
      message: { role: "user", content: text },
    }),
  );
  writeFileSync(path, `${lines.join("\n")}\n`);
  return path;
}
