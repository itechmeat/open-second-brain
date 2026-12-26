import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { checkConfigPermissions, doctor } from "../../src/core/doctor.ts";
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

  test.skipIf(process.platform === "win32")(
    "names the owner of another user's file and no command, by its path and through a link",
    () => {
      const path = join(work, "config.yaml");
      const link = join(work, "linked.yaml");
      writeFileSync(path, "installation_secret: value\n");
      chmodSync(path, 0o644);
      symlinkSync(path, link);
      const owner = statSync(path).uid;

      for (const config of [path, link]) {
        const result = checkConfigPermissions(config, owner + 1);

        expect(result.ok).toBe(false);
        expect(result.message).toContain(`user ${owner}`);
        expect(result.message).not.toContain("o2b update");
        expect(result.message).not.toContain("chmod");
        expect(result.fix).toBeUndefined();
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "tells the superuser that an update of theirs narrows another user's file, where it does",
    () => {
      const path = join(work, "config.yaml");
      const link = join(work, "linked.yaml");
      writeFileSync(path, "installation_secret: value\n");
      chmodSync(path, 0o644);
      symlinkSync(path, link);
      const owner = statSync(path).uid;
      // The superuser's own file is the case of any owner.
      if (owner === 0) return;

      for (const config of [path, link]) {
        const result = checkConfigPermissions(config, 0);

        expect(result.ok).toBe(false);
        expect(result.message).toContain(`user ${owner}`);
        expect(result.message.includes("`o2b update` run as the superuser")).toBe(config === path);
        expect(result.fix).toBeUndefined();
      }
    },
  );

  test("passes when there is no config", () => {
    const result = doctor({ vault: work, config: join(work, "absent", "config.yaml") }).find(
      (entry) => entry.name === "config_permissions",
    );

    // Windows has no such row at all.
    expect(result?.ok).toBe(process.platform === "win32" ? undefined : true);
  });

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
