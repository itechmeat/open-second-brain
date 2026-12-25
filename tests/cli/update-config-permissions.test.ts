import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { restrictMachineConfigPermissions } from "../../src/cli/update.ts";
import { shellWord } from "../../src/core/shell-quote.ts";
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

  // Root opens a file whatever its mode says, so nothing is refused to it.
  for (const [before, after] of [
    [0o040, 0o000],
    [0o020, 0o000],
    [0o244, 0o200],
  ] as const) {
    test.skipIf(CHMOD_CANNOT_DENY)(
      `narrows a ${before.toString(8)} config its owner cannot read, and says how to read it`,
      () => {
        const config = configOf("o2b-update-config-unreadable-", before);

        const result = restrictMachineConfigPermissions(config);

        expect(result.status).toBe("changed");
        expect(statSync(config).mode & 0o777).toBe(after);
        expect(result.reason).toContain("owner cannot read it");
        expect(result.reason).toEndWith(`\`chmod 600 ${shellWord(config)}\``);
      },
    );
  }

  test.skipIf(CHMOD_CANNOT_DENY)("the superuser changes no file it was refused to open", () => {
    const config = configOf("o2b-update-config-superuser-", 0o040);

    const result = restrictMachineConfigPermissions(config, process, { euid: 0 });

    expect(result.status).toBe("error");
    expect(result.reason).toContain("EACCES");
    expect(statSync(config).mode & 0o777).toBe(0o040);
  });

  // The calls are accepted and change nothing, as on a file system that stores no modes.
  for (const mode of CHMOD_CANNOT_DENY ? [0o644] : [0o644, 0o040]) {
    test.skipIf(process.platform === "win32")(
      `an unchanged ${mode.toString(8)} after the change is an error that names the file system`,
      () => {
        const config = configOf("o2b-update-config-kept-", mode);

        const result = restrictMachineConfigPermissions(config, process, {
          fchmod: () => {},
          chmod: () => {},
        });

        expect(result.status).toBe("error");
        expect(result.reason).toContain("file system");
        expect(statSync(config).mode & 0o777).toBe(mode);
      },
    );
  }

  test.skipIf(process.platform === "win32")("leaves a config of another user as it is", () => {
    const config = configOf("o2b-update-config-other-", 0o644);
    const owner = statSync(config).uid;

    const result = restrictMachineConfigPermissions(config, process, { euid: owner + 1 });

    expect(result.status).toBe("error");
    expect(result.reason).toContain(`user ${owner}`);
    expect(statSync(config).mode & 0o777).toBe(0o644);
  });

  test.skipIf(process.platform === "win32")("a dry run says what a real run would do", () => {
    const wide = configOf("o2b-update-config-dry-", 0o644);
    const result = restrictMachineConfigPermissions(wide, process, { dryRun: true });
    expect(result.status).toBe("skipped");
    expect(result.reason).toContain("a real run would remove");
    expect(statSync(wide).mode & 0o777).toBe(0o644);

    const narrow = configOf("o2b-update-config-dry-private-", 0o600);
    expect(restrictMachineConfigPermissions(narrow, process, { dryRun: true })).toEqual(
      restrictMachineConfigPermissions(narrow),
    );
  });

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
