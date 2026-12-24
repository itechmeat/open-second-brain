/**
 * The import of a transcript that cannot be read (review of PR 391,
 * comment 4): it answers the `IO` error, with the read's detail, the way
 * the former first-line read reported the same failure; `DETECT_FAIL`
 * stays for a readable file whose format no adapter recognises.
 *
 * The fixtures are synthetic: a directory in the transcript's place is
 * portable to every host, and the permission fixture is gated on
 * `CHMOD_CANNOT_DENY` (root reads through any mode bits, and Windows maps
 * `chmod` onto the read-only attribute).
 */
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { importSession } from "../../../../src/core/brain/sessions/import.ts";
import { SessionImportError } from "../../../../src/core/brain/sessions/types.ts";
import { bootstrapBrain } from "../../../../src/core/install/init.ts";
import { CHMOD_CANNOT_DENY } from "../../../helpers/platform.ts";

let tmp: string;
let vault: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-import-io-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  bootstrapBrain(vault);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

async function importOf(path: string): Promise<unknown> {
  try {
    return await importSession(vault, path, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "tester",
      now: new Date(),
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
  } catch (err) {
    return err;
  }
}

describe("the import of a transcript that cannot be read", () => {
  test("a path that is a directory answers the IO error, not DETECT_FAIL", async () => {
    const path = join(tmp, "transcript.jsonl");
    mkdirSync(path, { recursive: true });
    const caught = await importOf(path);
    expect(caught).toBeInstanceOf(SessionImportError);
    expect((caught as SessionImportError).code).toBe("IO");
    expect((caught as SessionImportError).message).toContain("cannot read session file");
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an existing transcript with no read permission answers the IO error with the read's detail",
    async () => {
      const path = join(tmp, "sealed.jsonl");
      writeFileSync(
        path,
        JSON.stringify({ parentUuid: null, sessionId: "s", entrypoint: "cli" }) + "\n",
      );
      chmodSync(path, 0o000);
      try {
        const caught = await importOf(path);
        expect(caught).toBeInstanceOf(SessionImportError);
        expect((caught as SessionImportError).code).toBe("IO");
        expect((caught as SessionImportError).message).toContain("cannot read session file");
        expect((caught as SessionImportError).message).not.toContain("autodetect");
      } finally {
        chmodSync(path, 0o644);
      }
    },
  );
});
