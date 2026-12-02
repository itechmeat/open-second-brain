import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { doctor } from "../../src/core/doctor.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";

pinHome("o2b-doctor-config-home-");
const mkTemp = tempDirs();
const work = mkTemp("o2b-doctor-config-mode-");

beforeEach(() => mkdirSync(work, { recursive: true }));
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("checkConfigPermissions", () => {
  // POSIX permission bits do not apply when process.platform === "win32".
  test.skipIf(process.platform === "win32")("reports a 0640 file with a repair command", () => {
    const path = join(work, "config.yaml");
    writeFileSync(path, "installation_secret: value\n", { mode: 0o640 });
    chmodSync(path, 0o640);

    const result = doctor({ vault: work, config: path }).find(
      (entry) => entry.name === "config_permissions",
    );

    expect(result?.ok).toBe(false);
    expect(result?.message).toContain(path);
    expect(result?.message).toContain("`o2b update` also narrows it");
    expect(result?.fix).toBe(`chmod 600 "${path}"`);
  });

  // POSIX permission bits do not apply when process.platform === "win32".
  test.skipIf(process.platform === "win32")(
    "does not point a symlinked config at o2b update, which leaves links alone",
    () => {
      const target = join(work, "linked-target.yaml");
      const path = join(work, "config.yaml");
      writeFileSync(target, "installation_secret: value\n", { mode: 0o644 });
      chmodSync(target, 0o644);
      symlinkSync(target, path);

      const result = doctor({ vault: work, config: path }).find(
        (entry) => entry.name === "config_permissions",
      );

      expect(result?.ok).toBe(false);
      expect(result?.message).toContain(path);
      expect(result?.message).not.toContain("o2b update");
      expect(result?.fix).toBe(`chmod 600 "${path}"`);
    },
  );

  // POSIX permission bits do not apply when process.platform === "win32".
  for (const mode of [0o400, 0o600]) {
    test.skipIf(process.platform === "win32")(`is silent for ${mode.toString(8)} config`, () => {
      const path = join(work, "config.yaml");
      writeFileSync(path, "installation_secret: value\n", { mode });
      chmodSync(path, mode);

      const result = doctor({ vault: work, config: path }).find(
        (entry) => entry.name === "config_permissions",
      );

      expect(result?.ok).toBe(true);
      expect(result?.fix).toBeUndefined();
    });
  }

  test.skipIf(process.platform === "win32")("does not suggest chmod when stat fails", () => {
    const path = join(work, "config.yaml");
    symlinkSync(path, path);

    const result = doctor({ vault: work, config: path }).find(
      (entry) => entry.name === "config_permissions",
    );

    expect(result?.ok).toBe(false);
    expect(result?.message).toContain("cannot inspect");
    expect(result?.fix).toBeUndefined();
  });
});
