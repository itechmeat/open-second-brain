/**
 * The preload of `refused-search-load.ts`: it puts a refusing opener in
 * front of the real one of the search door and writes down, when the
 * process ends, which groups were asked for, how many process ceilings
 * were armed and left, and how many interrupt listeners remained.
 */
import { readFileSync, writeFileSync } from "node:fs";

const OPENER_EXPORT = 'export { openSearch } from "./open.ts";';
const refused = process.env["O2B_REFUSED_GROUPS"]!.split(",");
const ceilingMs = Number(process.env["O2B_REFUSED_CEILING_MS"]);
const asked: string[] = [];

/** Whether a request for `names` is refused; every request is written down. */
function refuses(names: ReadonlyArray<string>): boolean {
  asked.push(...names);
  return refused.includes("*") || names.some((name) => refused.includes(name));
}
Object.assign(globalThis, { __searchLoadRefusal: refuses });

const REFUSING_OPENER = `
import { openSearch as realOpenSearch } from "./open.ts";
export const openSearch = () => new Proxy(realOpenSearch(), {
  get: (handle, name) => async (...names) => {
    if (globalThis.__searchLoadRefusal(name === "groups" ? names : [name])) {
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
    build.onLoad({ filter: /core[\\/]search[\\/]index\.ts$/ }, (args) => {
      const text = readFileSync(args.path, "utf8");
      if (!text.includes(OPENER_EXPORT)) {
        throw new Error("the search door changed its opener line");
      }
      return { loader: "ts", contents: text.replace(OPENER_EXPORT, () => REFUSING_OPENER) };
    });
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
