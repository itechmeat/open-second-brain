import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { setConfigValue } from "../../src/core/config.ts";
import { writeDeviceSettings } from "../../src/core/store-migration/device-config.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const work = mkTemp("o2b-config-mode-");

beforeEach(() => mkdirSync(work, { recursive: true }));
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("machine configuration file permissions", () => {
  // POSIX permission bits do not apply when process.platform === "win32".
  test.skipIf(process.platform === "win32")("new config and its new parent are private", () => {
    const path = join(work, "new-parent", "config.yaml");
    setConfigValue("installation_secret", "private-value", path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(work, "new-parent")).mode & 0o777).toBe(0o700);
  });

  // POSIX permission bits do not apply when process.platform === "win32".
  test.skipIf(process.platform === "win32")(
    "rewriting a 0644 config keeps content and leaves it 0600",
    () => {
      const path = join(work, "config.yaml");
      // The value comes from a variable, as in the other config tests, so no
      // credential-shaped literal stands in the source.
      const kept = "old-value";
      writeFileSync(path, `installation_secret: ${kept}\nexisting: retained\n`, { mode: 0o644 });
      chmodSync(path, 0o644);

      setConfigValue("updated", "value", path);

      expect(readFileSync(path, "utf8")).toContain(`installation_secret: "${kept}"`);
      expect(readFileSync(path, "utf8")).toContain('existing: "retained"');
      expect(statSync(path).mode & 0o777).toBe(0o600);
    },
  );

  // The fixture is read-only for its owner, which chmod cannot make on Windows or as root.
  test.skipIf(CHMOD_CANNOT_DENY)("keeps an existing 0400 config at 0400", () => {
    const path = join(work, "read-only-config.yaml");
    writeFileSync(path, "existing: retained\n", { mode: 0o400 });
    chmodSync(path, 0o400);

    setConfigValue("updated", "value", path);

    expect(statSync(path).mode & 0o777).toBe(0o400);
  });

  // The fixture is read-only for its owner, which chmod cannot make on Windows or as root.
  test.skipIf(CHMOD_CANNOT_DENY)("migration rewrite keeps an existing 0400 config at 0400", () => {
    const path = join(work, "migration-read-only.yaml");
    writeFileSync(path, "installation_secret: retained\n", { mode: 0o400 });
    chmodSync(path, 0o400);

    writeDeviceSettings([{ line: 'device_id: "device-value"' }], path);

    expect(statSync(path).mode & 0o777).toBe(0o400);
  });

  for (const [before, after] of [
    [0o755, 0o600],
    [0o640, 0o600],
    [0o444, 0o400],
  ] as const) {
    // POSIX permission bits do not apply when process.platform === "win32".
    test.skipIf(process.platform === "win32")(
      `a rewrite of a ${before.toString(8)} config leaves it ${after.toString(8)}`,
      () => {
        const set = join(work, `set-${before.toString(8)}.yaml`);
        writeFileSync(set, "existing: retained\n", { mode: before });
        chmodSync(set, before);
        setConfigValue("updated", "value", set);
        expect(statSync(set).mode & 0o777).toBe(after);

        const migrated = join(work, `migrated-${before.toString(8)}.yaml`);
        writeFileSync(migrated, "existing: retained\n", { mode: before });
        chmodSync(migrated, before);
        writeDeviceSettings([{ line: 'device_id: "device-value"' }], migrated);
        expect(statSync(migrated).mode & 0o777).toBe(after);
      },
    );
  }

  // POSIX permission bits do not apply when process.platform === "win32".
  test.skipIf(process.platform === "win32")("migration rewrite leaves a 0644 config 0600", () => {
    const path = join(work, "migration.yaml");
    writeFileSync(path, "installation_secret: old-secret\n", { mode: 0o644 });
    chmodSync(path, 0o644);

    writeDeviceSettings([{ line: 'device_id: "device-value"' }], path);

    expect(readFileSync(path, "utf8")).toContain("installation_secret: old-secret");
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});
