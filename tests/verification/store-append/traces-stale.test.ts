/**
 * A kept trace goes stale with the model: a change of an action the trace
 * takes, made in a temporary copy of the model, makes the re-derived trace
 * differ at the first state that action produced, while a change of an
 * action the trace never takes leaves it as it was. The protocol folder
 * itself is only read.
 */
import { describe, expect, test } from "bun:test";
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDirs } from "../../helpers/temp-dir.ts";
import { assertSameTrace, parseItf } from "./itf.ts";
import {
  DERIVE_TEST_TIMEOUT_MS,
  deriveTrace,
  PROTOCOL_DIR,
  readManifest,
  TRACES_DIR,
  TraceError,
} from "./traces.ts";

const mkTemp = tempDirs();
const FILE = "restartStamps-witness.itf.json";

/** A copy of the model files with one replacement in `append.qnt`. */
function modelCopy(from: string, to: string): string {
  const dir = mkTemp("o2b-store-append-model-");
  for (const name of readdirSync(PROTOCOL_DIR).filter((n) => n.endsWith(".qnt"))) {
    copyFileSync(join(PROTOCOL_DIR, name), join(dir, name));
  }
  const path = join(dir, "append.qnt");
  const text = readFileSync(path, "utf8");
  expect(text.split(from).length).toBe(2);
  writeFileSync(path, text.replace(from, to));
  return dir;
}

describe("a changed model invalidates a kept trace", () => {
  const entry = readManifest().find((e) => e.file === FILE)!;
  const kept = parseItf(readFileSync(join(TRACES_DIR, FILE), "utf8"), FILE);
  const actions = kept.states.map((s) => s["mbt::actionTaken"]);

  test(
    "a change of an action the trace takes fails at its first step",
    async () => {
      expect(actions[2]).toBe("replace");
      expect(actions.indexOf("replace")).toBe(2);
      const dir = modelCopy(
        "wallAt: env.wall, readAt: me.readBy",
        "wallAt: env.wall + 1, readAt: me.readBy",
      );
      const fresh = parseItf(await deriveTrace(entry, dir), "fresh");
      expect(() => assertSameTrace(kept, fresh, FILE)).toThrow(/state 2 differs/);
    },
    DERIVE_TEST_TIMEOUT_MS,
  );

  test(
    "a change of an action the trace never takes leaves it valid",
    async () => {
      expect(actions).not.toContain("peek");
      const dir = modelCopy("local: disk.visible, peeked: true", "local: ZERO, peeked: true");
      const fresh = parseItf(await deriveTrace(entry, dir), "fresh");
      expect(() => assertSameTrace(kept, fresh, FILE)).not.toThrow();
    },
    DERIVE_TEST_TIMEOUT_MS,
  );
});

describe("a derivation that misses its witness", () => {
  test(
    "is refused, so nothing is written for it",
    async () => {
      const entry = readManifest().find((e) => e.file === "pendingBody-witness.itf.json")!;
      // Two steps cannot reach the missing-body read the witness shows.
      const short = { ...entry, maxSteps: 2 };
      const refusal = await deriveTrace(short).then(
        () => null,
        (error: unknown) => error,
      );
      expect(refusal).toBeInstanceOf(TraceError);
      expect((refusal as Error).message).toMatch(/not with a reached witness/);
    },
    DERIVE_TEST_TIMEOUT_MS,
  );
});
