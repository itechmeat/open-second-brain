/**
 * The preload of `refused-search-load.ts`: it puts a refusing opener in
 * front of the real ones of the search and the upkeep door, a group of the
 * second named with the prefix `upkeep.`, and writes down, when the
 * process ends, which groups were asked for, how many process ceilings
 * were armed and left, and how many interrupt listeners remained.
 */
import { readFileSync, writeFileSync } from "node:fs";

const openerExport = (opener: string): string => `export { ${opener} } from "./open.ts";`;
const UPKEEP_PREFIX = "upkeep.";
const refused = process.env["O2B_REFUSED_GROUPS"]!.split(",");
const ceilingMs = Number(process.env["O2B_REFUSED_CEILING_MS"]);
const asked: string[] = [];

/** Whether a request for `names` is refused; a request for a search group, or for a refused upkeep group, is written down. */
function refuses(names: ReadonlyArray<string>): boolean {
  asked.push(...names.filter((name) => !name.startsWith(UPKEEP_PREFIX) || refused.includes(name)));
  // `*` stands for every search group; an upkeep group is refused by its name alone.
  return names.some(
    (name) => refused.includes(name) || (refused.includes("*") && !name.startsWith(UPKEEP_PREFIX)),
  );
}
Object.assign(globalThis, { __searchLoadRefusal: refuses });

const refusingOpener = (opener: string, prefix: string): string => `
import { ${opener} as realOpener } from "./open.ts";
export const ${opener} = () => new Proxy(realOpener(), {
  get: (handle, name) => async (...names) => {
    const asked = (name === "groups" ? names : [name]).map((group) => ${JSON.stringify(prefix)} + group);
    if (globalThis.__searchLoadRefusal(asked)) {
      throw new Error(${JSON.stringify(process.env["O2B_REFUSED_MESSAGE"])});
    }
    return handle[name](...names);
  },
});
`;

const armed = new Set<unknown>();
let ceilings = 0;
const realSet = globalThis.setTimeout;
const realClear = globalThis.clearTimeout;
globalThis.setTimeout = Object.assign((...args: Parameters<typeof realSet>) => {
  const timer = realSet(...args);
  if (args[1] === ceilingMs) {
    ceilings += 1;
    armed.add(timer);
  }
  return timer;
}, realSet) as typeof realSet;
globalThis.clearTimeout = ((timer: Parameters<typeof realClear>[0]) => {
  armed.delete(timer);
  realClear(timer);
}) as typeof realClear;

Bun.plugin({
  name: "refused-search-load",
  setup(build) {
    for (const [filter, opener, prefix] of [
      [/core[\\/]search[\\/]index\.ts$/, "openSearch", ""],
      [/core[\\/]upkeep[\\/]index\.ts$/, "openUpkeep", UPKEEP_PREFIX],
    ] as const) {
      build.onLoad({ filter }, (args) => {
        const text = readFileSync(args.path, "utf8");
        if (!text.includes(openerExport(opener))) {
          throw new Error(`the door of ${opener} changed its opener line`);
        }
        return {
          loader: "ts",
          contents: text.replace(openerExport(opener), () => refusingOpener(opener, prefix)),
        };
      });
    }
  },
});

process.on("exit", () => {
  writeFileSync(
    process.env["O2B_REFUSED_OUT"]!,
    JSON.stringify({
      asked,
      ceilings,
      ceilingsLeft: armed.size,
      interruptListeners: process.listenerCount("SIGINT") + process.listenerCount("SIGTERM"),
    }),
  );
});
