/**
 * `event_time` of `brain_feedback` is kept as the date of the signal, so it
 * is taken exactly or refused. The engine's own date parser reads words in
 * the machine's time zone, which lands on the day before east of Greenwich,
 * and rolls a day that does not exist into the next month.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { toolBrainFeedback } from "../../src/mcp/brain/feedback-tool.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { restrictToOwner } from "../../src/core/runtime/index.ts";
import { switchDevice } from "../core/brain/fixtures/memory-twins.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { digestVaultTree } from "../helpers/vault-digest.ts";

const ZONES = ["Europe/Paris", "America/New_York"];
const savedZone = process.env["TZ"];
let env: StoreEnv | undefined;
afterEach(() => {
  if (savedZone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = savedZone;
  env?.cleanup();
  env = undefined;
});

let calls = 0;
function feedback(eventTime: string): Promise<Record<string, unknown>> {
  const context = {
    protectToOwner: restrictToOwner,
    vault: env!.vault,
    vaultOrNull: env!.vault,
    configPath: env!.configPath,
    repoRoot: null,
    agentName: "me-agent",
  } as ServerContext;
  calls += 1;
  return toolBrainFeedback(context, {
    topic: `terns-${calls}`,
    signal: "positive",
    principle: `Count the terns of colony ${calls}.`,
    event_time: eventTime,
  });
}

/** Everything the machine holds: the vault and the store. */
const held = (): string => `${digestVaultTree(env!.vault)} ${digestVaultTree(env!.storeRoot)}`;

const REFUSED = [
  "May 2 2023",
  "2 May 2023",
  "2023/05/02",
  "2023-5-2",
  "2023",
  "2023-05",
  "2023-02-31",
  "2023-02-29",
  "2023-13-01",
  "2023-02-31T10:00:00Z",
  "2023-05-02T25:00:00Z",
  "2023-05-02T10:00:00+99:00",
  "2023-05-02T10",
  "2023-05-02Z",
  "yesterday",
];

/** Each accepted form, and the day of the signal it is stored under. */
const ACCEPTED: ReadonlyArray<readonly [string, string]> = [
  ["2023-05-02", "2023-05-02"],
  ["2024-02-29", "2024-02-29"],
  [" 2023-05-02 ", "2023-05-02"],
  ["2023-05-02T10:00Z", "2023-05-02"],
  ["2023-05-02T23:59:59.999Z", "2023-05-02"],
  ["2023-05-02t10:00:00z", "2023-05-02"],
  ["2023-05-02 10:00:00Z", "2023-05-02"],
  ["+002023-05-02", "2023-05-02"],
  // The zone the caller names counts: these are other days in UTC.
  ["2023-05-02T01:00:00+02:00", "2023-05-01"],
  ["2023-05-02T23:00:00-0500", "2023-05-03"],
  ["2023-05-02T24:00:00Z", "2023-05-03"],
  // No zone: UTC, so the day is the one that was written.
  ["2023-05-02T00:30:00", "2023-05-02"],
  ["2023-05-02T23:30", "2023-05-02"],
];

for (const machine of ["store", "files"] as const) {
  describe(`event_time of brain_feedback (${machine})`, () => {
    const start = (): void => {
      env = makeStoreEnv("o2b-mcp-fb-event-time-", { dualWrite: false });
      if (machine === "store") switchDevice(env);
    };

    test("a date that is not exact or does not exist is refused, and nothing is written", async () => {
      start();
      const before = held();
      for (const zone of ZONES) {
        process.env["TZ"] = zone;
        for (const form of REFUSED) {
          const answer: unknown = await feedback(form).catch((err: unknown) => err);
          expect([form, answer instanceof MCPError]).toEqual([form, true]);
          const { message } = answer as MCPError;
          for (const part of ["event_time", "YYYY-MM-DD", JSON.stringify(form)]) {
            expect(message).toContain(part);
          }
        }
      }
      expect(held()).toBe(before);
    });

    test("an exact form is stored under its own day in every time zone", async () => {
      start();
      for (const zone of ZONES) {
        process.env["TZ"] = zone;
        for (const [form, day] of ACCEPTED) {
          const id = String((await feedback(form))["signal_id"]);
          expect([form, /^sig-(\d{4}-\d{2}-\d{2})-/u.exec(id)?.[1]]).toEqual([form, day]);
        }
      }
    });
  });
}
