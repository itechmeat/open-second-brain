import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { OPTIONAL_PACKED_PATHS } from "../../../scripts/pack-manifest.ts";

const workflow = readFileSync(".github/workflows/release.yml", "utf8");
const publish = workflow.split("  publish:\n")[1]?.split("  publish-smoke:\n")[0] ?? "";
const smoke = workflow.split("  publish-smoke:\n")[1] ?? "";
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const ciForwarder = ci.split("  forwarder:\n")[1]?.split("\n  mcp-shared-mode:\n")[0] ?? "";

test("registry publish workflow keeps verification and identity boundaries", () => {
  expect(publish).not.toBe("");
  expect(publish).toContain("needs: [verify, forwarder]");
  expect(publish).toContain("environment: npm-publish");
  expect(publish).toContain("id-token: write");
  expect((workflow.match(/id-token: write/g) ?? []).length).toBe(1);
  expect(workflow).not.toMatch(/secrets\.[A-Za-z_]*NPM|secrets\.[A-Za-z_]*REGISTRY/i);
  expect(publish).toContain("action: ${{ steps.plan.outputs.action }}");
  expect(publish).toContain("tag: ${{ steps.plan.outputs.tag }}");
  expect(publish).toContain("version: ${{ steps.plan.outputs.version }}");
  expect(publish).toMatch(
    /if: steps\.plan\.outputs\.action == 'publish'[\s\S]*?npm publish "\$TARBALL"/,
  );
  expect(publish).toContain("path: ${{ steps.pack.outputs.path }}");
  expect(publish).toContain('bun run scripts/pack-manifest.ts --tarball "$tarball" --release');
  expect(publish).not.toContain("pack:check");
  expect(publish.indexOf("Compare release tag to package version")).toBeGreaterThanOrEqual(0);
  expect(publish.indexOf("Pack checked tarball")).toBeGreaterThanOrEqual(0);
  expect(publish.indexOf("Compare release tag to package version")).toBeLessThan(
    publish.indexOf("Pack checked tarball"),
  );
  expect(publish).toContain("npm@$NPM_VERSION");
  expect(publish).toContain("NPM_VERSION: 11.21.3");
  expect(publish).toContain("group: registry-publish-open-second-brain");
  expect(publish).toContain("cancel-in-progress: false");
  expect(publish).toContain(
    "name: open-second-brain-${{ github.run_id }}-${{ github.run_attempt }}",
  );
  expect(publish).not.toContain("name: open-second-brain-${{ github.ref_name }}");
  expect(smoke).toContain("if: needs.publish.outputs.action == 'publish'");
});

test("the release places the five CI-built forwarder binaries before the pack, and the build job publishes nothing", () => {
  const forwarder = workflow.split("  forwarder:\n")[1]?.split("  publish:\n")[0] ?? "";
  expect(forwarder).not.toBe("");
  expect(forwarder).toContain("needs: verify");
  const platforms = OPTIONAL_PACKED_PATHS.map((path) => path.split("/")[3]!);
  expect(platforms).toHaveLength(5);
  for (const job of [forwarder, ciForwarder]) {
    const built = [...job.matchAll(/- platform: (\S+)\n\s+runner: (\S+)/g)];
    expect(built.map((match) => match[1])).toEqual(platforms);
    // The one for Windows is built on Windows, and its file has the ending the system runs.
    const runners = new Map(built.map((match) => [match[1], match[2]]));
    expect(runners.get("win32-x64")).toBe("windows-latest");
    expect(job).toMatch(/- platform: win32-x64\n\s+runner: windows-latest\n\s+suffix: \.exe\n/);
    expect(job).toContain(
      "BINARY: native/forward/bin/${{ matrix.platform }}/o2b-forward${{ matrix.suffix }}",
    );
    expect(job).toContain('"$BINARY" --print-socket "$PWD" bun mcp');
  }
  // Every file the package may carry is placed, under the name it has there.
  const placed = /for binary in ([^;]+); do/.exec(publish)?.[1]?.split(/[\s\\]+/) ?? [];
  expect(placed.map((path) => `native/forward/bin/${path}`)).toEqual([...OPTIONAL_PACKED_PATHS]);
  expect(forwarder).toContain('test "$first" = "$second"');
  expect(ciForwarder).toContain('test "$first" = "$second"');
  expect(forwarder).toContain("name: release-forwarder-${{ matrix.platform }}");
  expect(forwarder).not.toContain("id-token");
  expect(forwarder).not.toContain("npm publish");
  expect(forwarder).not.toContain("environment:");
  expect(forwarder).not.toMatch(/contents: write/);
  // Placed, executable, before the pack that checks them.
  const place = publish.indexOf("Place the forwarder binaries");
  expect(publish.indexOf("Fetch the forwarder binaries")).toBeGreaterThanOrEqual(0);
  expect(place).toBeGreaterThan(publish.indexOf("Fetch the forwarder binaries"));
  expect(place).toBeLessThan(publish.indexOf("Pack checked tarball"));
  expect(publish).toContain("install -m 0755");
  expect(publish).toContain("pattern: release-forwarder-*");
  // Its package index is fresh before it installs the static C library.
  for (const job of [forwarder, ciForwarder]) {
    expect(job).toContain("apt-get update");
    expect(job.indexOf("apt-get update")).toBeLessThan(job.indexOf("apt-get install"));
  }
  // A macOS build whose signature fails is a failed build, never a binary
  // the kernel kills at its first run.
  const build = readFileSync("native/forward/build.sh", "utf8");
  expect(build).not.toMatch(/codesign[^\n]*\|\| true/);
  expect(build).not.toMatch(/strip -x[^\n]*\|\| true/);
  // The release still starts only on a version tag or by hand.
  const on = workflow.split("\non:\n")[1]?.split("\npermissions:")[0] ?? "";
  expect(on).toContain('      - "v*"');
  expect(on).toContain("workflow_dispatch:");
  expect(on).not.toContain("pull_request");
});
