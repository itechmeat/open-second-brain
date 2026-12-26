/**
 * How hard the compressor of a recovery point works: as hard as it can
 * where only the caller waits, and quickly in a process that bounds its
 * synchronous waits, because there it holds every other caller too.
 *
 * POSIX only: the compressor is an `sh` script that writes down its
 * arguments. The level is the same choice on Windows.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import { BRAIN_SNAPSHOT_REASON } from "../../../src/core/brain/types.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { armSynchronousStretch } from "../../../src/core/lock-wait-allowance.ts";
import { createSnapshot } from "../../../src/core/snapshots/snapshot.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { HELD_STRETCH_MS, heldByUnanswering } from "../../helpers/unanswering-program.ts";

const mkTemp = tempDirs();
const savedPath = process.env["PATH"];
let disarm: () => void = () => {};

afterEach(() => {
  disarm();
  disarm = () => {};
  if (savedPath === undefined) delete process.env["PATH"];
  else process.env["PATH"] = savedPath;
});

/** The compression level a recovery point is packed at. */
function levelOfSnapshot(): string {
  const root = mkTemp("o2b-snapshot-packing-");
  const log = join(root, "arguments");
  for (const dir of ["bin", "vault", "vault/Brain"]) mkdirSync(join(root, dir));
  writeFileSync(join(root, "vault", "Brain", "note.md"), "# Note\n");
  writeFileSync(join(root, "bin", "zstd"), `#!/bin/sh\necho "$1" > '${log}'\nexit 1\n`);
  chmodSync(join(root, "bin", "zstd"), 0o755);
  process.env["PATH"] = `${join(root, "bin")}${delimiter}${savedPath ?? ""}`;
  expect(() =>
    createSnapshot(
      join(root, "vault"),
      "packing",
      { reason: BRAIN_SNAPSHOT_REASON.dream },
      defaultConfigPath(),
    ),
  ).toThrow("zstd exited with status 1");
  return readFileSync(log, "utf8").trim();
}

describe.skipIf(process.platform === "win32")("the compressor of a recovery point", () => {
  test("works as hard as it can where only the caller waits", () => {
    expect(levelOfSnapshot()).toBe("-19");
  });

  test("is quick in a process that serves other callers meanwhile", () => {
    disarm = armSynchronousStretch();
    expect(levelOfSnapshot()).toBe("-9");
  });

  test("is stopped soon, and leaves no archive, when it hangs in such a process", () => {
    const root = mkTemp("o2b-snapshot-hanging-");
    const vault = join(root, "vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(join(vault, "Brain", "note.md"), "# Note\n");
    const held = heldByUnanswering(root, "zstd", () => {
      try {
        const options = { reason: BRAIN_SNAPSHOT_REASON.dream };
        return createSnapshot(vault, "hanging", options, defaultConfigPath()).path;
      } catch (error) {
        return (error as Error).message;
      }
    });
    expect(held.answer).toContain("run the same operation with the o2b command");
    // Five allowances for the archive, and a margin far under the nine seconds it sleeps.
    expect(held.heldMs).toBeLessThan(5 * HELD_STRETCH_MS + 3_000);
    expect(readdirSync(join(vault, "Brain", ".snapshots"))).toEqual([]);
  }, 20_000);
});
