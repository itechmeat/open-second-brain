/**
 * The preload of `surface-registrations.test.ts`: it hands out the
 * registry of the dream work operations, which its file keeps to itself,
 * and writes down the registered names in their order when the process
 * ends. It is a committed file, so the test selection can name what a
 * spawned surface runs.
 */
import { readFileSync, writeFileSync } from "node:fs";

const out = process.env["O2B_REGISTRY_OUT"]!;
const held = globalThis as { workRegistry?: ReadonlyMap<string, unknown> };
Bun.plugin({
  name: "o2b-work-registry",
  setup(build) {
    build.onLoad({ filter: /[\\/]core[\\/]dream[\\/]queue[\\/]operations\.ts$/ }, ({ path }) => ({
      loader: "ts",
      contents: `${readFileSync(path, "utf8")}\nglobalThis.workRegistry = registry;\n`,
    }));
  },
});
process.on("exit", () => {
  writeFileSync(out, JSON.stringify([...(held.workRegistry?.keys() ?? [])]));
});
