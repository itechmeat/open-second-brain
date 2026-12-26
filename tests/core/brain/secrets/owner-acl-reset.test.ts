/**
 * A path the owner restriction had to reset is open to every account it
 * inherits until it is restricted again, so that last step is not cut short
 * by what the process waited before. The tools are stand-ins, found on PATH
 * by the name the code gives them; a file of its own, for the process keeps
 * the user it read.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { boundThread } from "../../../helpers/shared-thread.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SID = "S-1-5-21-1111111111-2222222222-3333333333-1001";
/** Longer than the least time any command gets, far under the limit of the tool. */
const SLOW_STEP_S = 2;

// POSIX only: the stand-ins are `sh` scripts.
describe.skipIf(process.platform === "win32")("a path that was reset", () => {
  // A reset that was stopped may have opened the path already; it is no success.
  test.each([
    ["the last step is slow", "", `sleep ${SLOW_STEP_S};`, true],
    ["the reset is stopped", `exec sleep ${SLOW_STEP_S}`, "", false],
  ])(
    "is restricted again however little the process may still wait: %s",
    (_, reset, last, done) => {
      const dir = mkdtempSync(join(tmpdir(), "o2b-acl-reset-"));
      const log = join(dir, "log");
      const saved = { PATH: process.env["PATH"], SystemRoot: process.env["SystemRoot"] };
      process.env["PATH"] = `${dir}${delimiter}${saved.PATH ?? ""}`;
      process.env["SystemRoot"] = "C:\\W";
      const tool = (name: string, body: string): void => {
        const path = join(dir, `C:\\W\\System32\\${name}`);
        writeFileSync(path, `#!/bin/sh\n${body}\n`);
        chmodSync(path, 0o755);
      };
      tool("whoami.exe", `echo '"host\\user","${SID}"'`);
      // Lists a second entry, so the path is reset.
      tool(
        "icacls.exe",
        `case "$2" in
/reset) echo reset >> '${log}'; ${reset} ;;
/inheritance:r)
  if [ -f '${log}' ]; then ${last} echo restricted >> '${log}'; fi ;;
*) printf 'one\\ntwo\\n\\n' ;;
esac`,
      );
      const disarm = boundThread(600);
      try {
        expect(restrictToOwner(join(dir, "keyfile"), "file", "win32")).toBe(done);
        expect(readFileSync(log, "utf8")).toBe("reset\nrestricted\n");
      } finally {
        disarm();
        for (const [name, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
