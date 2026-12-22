/**
 * The preload of `route-load-trace.ts`: records every module the child
 * resolves, at the instant `O2B_TRACE_NOW` names, and writes the sorted
 * list to the file `O2B_TRACE_OUT` names when the child ends.
 */
import { appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setSystemTime } from "bun:test";

const out = process.env["O2B_TRACE_OUT"]!;
setSystemTime(new Date(process.env["O2B_TRACE_NOW"]!));
const seen = new Set<string>();
Bun.plugin({
  name: "o2b-route-trace",
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      const spec = args.path;
      const importer = args.importer;
      seen.add(spec.startsWith(".") && importer ? resolve(dirname(importer), spec) : spec);
      return undefined;
    });
  },
});
process.on("exit", () => {
  appendFileSync(out, `${[...seen].toSorted().join("\n")}\n`);
});
