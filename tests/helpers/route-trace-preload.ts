/**
 * The preload of `route-load-trace.ts`: it freezes the clock at the
 * captured instant, records every module the process resolves and, when
 * the process ends, writes down the `src/` files among them, relative to
 * the repository. It is a committed file, so the test selection can name
 * what a traced child runs.
 */
import { appendFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { setSystemTime } from "bun:test";

const REPO = resolve(import.meta.dir, "..", "..");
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
  const files = [...seen]
    .filter((path) => isAbsolute(path))
    .map((path) => relative(REPO, path).replaceAll("\\", "/"))
    .filter((path) => path.startsWith("src/"));
  appendFileSync(out, `${files.toSorted().join("\n")}\n`);
});
