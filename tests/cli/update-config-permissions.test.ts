import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { restrictMachineConfigPermissions } from "../../src/cli/update.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

/** A machine config of `mode` under a fresh temporary HOME. */
function configOf(prefix: string, mode: number): string {
  const home = mkTemp(prefix);
  const config = join(home, ".config", "open-second-brain", "config.yaml");
  mkdirSync(join(home, ".config", "open-second-brain"), { recursive: true });
  writeFileSync(config, "secret: value\n", { mode });
  chmodSync(config, mode);
  return config;
}

describe("o2b update machine config permissions", () => {
  test.skipIf(process.platform === "win32")("narrows the config under a temporary HOME", () => {
    const config = configOf("o2b-update-config-home-", 0o644);

    const result = restrictMachineConfigPermissions(config);

    expect(result.status).toBe("changed");
    expect(statSync(config).mode & 0o777).toBe(0o600);
    expect(readFileSync(config, "utf8")).toBe("secret: value\n");
  });

  for (const [before, after] of [
    [0o755, 0o600],
    [0o640, 0o600],
    [0o444, 0o400],
  ] as const) {
    // POSIX permission bits do not apply when process.platform === "win32".
    test.skipIf(process.platform === "win32")(
      `narrows a ${before.toString(8)} config to ${after.toString(8)} and never widens it`,
      () => {
        const config = configOf("o2b-update-config-table-", before);

        expect(restrictMachineConfigPermissions(config).status).toBe("changed");
        expect(statSync(config).mode & 0o777).toBe(after);
      },
    );
  }

  test.skipIf(process.platform === "win32")("does not create a missing config", () => {
    const home = mkTemp("o2b-update-config-missing-home-");
    const config = join(home, ".config", "open-second-brain", "config.yaml");

    expect(restrictMachineConfigPermissions(config).status).toBe("skipped");
    expect(() => statSync(config)).toThrow();
  });

  // The fixture is read-only for its owner, which chmod cannot make on Windows or as root.
  test.skipIf(CHMOD_CANNOT_DENY)("leaves an already private 0400 config unchanged", () => {
    const home = mkTemp("o2b-update-config-private-home-");
    const config = join(home, ".config", "open-second-brain", "config.yaml");
    mkdirSync(join(home, ".config", "open-second-brain"), { recursive: true });
    writeFileSync(config, "secret: value\n", { mode: 0o400 });
    chmodSync(config, 0o400);

    const result = restrictMachineConfigPermissions(config);

    expect(result.status).toBe("ok");
    expect(statSync(config).mode & 0o777).toBe(0o400);
  });

  test.skipIf(process.platform === "win32")("leaves a symbolic link target unchanged", () => {
    const home = mkTemp("o2b-update-config-link-home-");
    const outside = mkTemp("o2b-update-config-target-");
    const target = join(outside, "config.yaml");
    const config = join(home, ".config", "open-second-brain", "config.yaml");
    mkdirSync(join(home, ".config", "open-second-brain"), { recursive: true });
    writeFileSync(target, "secret: value\n", { mode: 0o644 });
    chmodSync(target, 0o644);
    symlinkSync(target, config);

    const result = restrictMachineConfigPermissions(config);

    expect(result.status).toBe("skipped");
    expect(result.reason).toContain("symbolic link");
    expect(statSync(target).mode & 0o777).toBe(0o644);
  });

  test("is skipped on Windows and leaves the file as it is", () => {
    const config = configOf("o2b-update-config-windows-", 0o644);

    const result = restrictMachineConfigPermissions(config, { platform: "win32" });

    expect(result.status).toBe("skipped");
    expect(result.reason).toContain("Windows");
    if (process.platform !== "win32") expect(statSync(config).mode & 0o777).toBe(0o644);
  });

  // A path below a regular file fails `lstat` with ENOTDIR on POSIX.
  test.skipIf(process.platform === "win32")("reports a failure as an error status", () => {
    const home = mkTemp("o2b-update-config-error-home-");
    const file = join(home, "not-a-directory");
    writeFileSync(file, "x\n");

    const result = restrictMachineConfigPermissions(join(file, "config.yaml"));

    expect(result.status).toBe("error");
    expect(result.reason).toContain("ENOTDIR");
  });
});
