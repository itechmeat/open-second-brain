/**
 * The hooks that run on a machine, by event: those `hooks/hooks.json` names
 * for the host, and the parts of a session's end that the worker of the
 * session capture runs behind the one command of `SessionEnd`. A part is
 * known by what it imports: the file that says how it answers the worker.
 */
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const HOOKS_DIR = resolve(import.meta.dir, "..", "..", "hooks");
const END_PART_IMPORT = 'from "./lib/session-end-part.ts"';

/** The hooks the worker runs at a session's end. */
export function sessionEndParts(): string[] {
  return readdirSync(HOOKS_DIR)
    .filter((name) => name.endsWith(".ts"))
    .filter((name) => readFileSync(join(HOOKS_DIR, name), "utf8").includes(END_PART_IMPORT))
    .map((name) => basename(name, ".ts"))
    .toSorted();
}

/** Every `event:hook` pair that runs. */
export function hookPairs(): string[] {
  const { hooks } = JSON.parse(readFileSync(join(HOOKS_DIR, "hooks.json"), "utf8")) as {
    hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>>;
  };
  const named = Object.entries(hooks).flatMap(([event, groups]) =>
    groups.flatMap((group) =>
      group.hooks.map(({ command }) => {
        const name = /exec o2b-hook ([a-z][a-z-]*); exit 0$/.exec(command)?.[1];
        if (name === undefined) throw new Error(`no hook is named by: ${command}`);
        return `${event}:${name}`;
      }),
    ),
  );
  return [...new Set([...named, ...sessionEndParts().map((name) => `SessionEnd:${name}`)])];
}

/** The name of every hook that runs, once. */
export function hookNames(): string[] {
  return [...new Set(hookPairs().map((pair) => pair.slice(pair.indexOf(":") + 1)))].toSorted();
}
