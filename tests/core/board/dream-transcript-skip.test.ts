/**
 * The launched dream agent's own transcript holds the turns and titles it
 * was served; the board never reads it (change task-board, lead ruling
 * 10.2 on the code review of WP14): a log whose first user message is the
 * dream session line is skipped by the board's enumerator, so a pass
 * offers nothing of it and no file of the store, the vault or this
 * device's state takes a word of it.
 */
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { dreamSessionLine } from "../../../src/core/brain/dream-queue/dream-session.ts";
import {
  boardPass,
  filesText,
  itemsOf,
  ledgerOf,
  opsEnv,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const MARKER = "zqdreamservedzq";

describe("the dream agent's own transcript (ruling 10.2)", () => {
  test("a log opening with the dream session line, holding served turns and titles with a marker: no offer, no ledger entry, and the marker in no file of the store, the vault or the device state", async () => {
    const e = (env = opsEnv("o2b-dream-transcript-"));
    const dream = writeLog(e, "s-dream", [
      {
        role: "user",
        text: `${dreamSessionLine("run-1")} Served: please remind me to ${MARKER} the passport`,
      },
      { role: "assistant", text: `{"candidates":[{"title":"Renew ${MARKER}"}]}` },
    ]);
    const kept = writeLog(e, "s-kept", [
      { role: "user", text: "Please remind me to renew the passport this week" },
      { role: "assistant", text: "I will keep the passport renewal in mind" },
    ]);
    await boardPass(e);
    expect(itemsOf(e).map((item) => item.body.subject)).toEqual([kept]);
    expect(ledgerOf(e, dream)).toBeUndefined();
    for (const dir of [e.d.e.storeRoot, e.d.e.vault, e.store().deviceStateDir]) {
      expect(filesText(dir)).not.toContain(MARKER);
    }
  });
});
