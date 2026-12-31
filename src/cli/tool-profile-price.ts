/** The price of the tool profile a written launch of the server names. */
import { toolProfilePrice } from "../core/text/index.ts";

const FLAG = "--tool-profile";

/**
 * What the profile among `args` costs (`toolProfilePrice`), or null. A
 * registration writes the flag and its value apart, the background server as
 * one word; without the flag the launch takes `fallback`.
 */
export function launchPrice(args: ReadonlyArray<string>, fallback?: string): string | null {
  const at = args.findIndex((arg) => arg === FLAG || arg.startsWith(`${FLAG}=`));
  if (at === -1) return toolProfilePrice(fallback);
  return toolProfilePrice(args[at] === FLAG ? args[at + 1] : args[at]!.slice(FLAG.length + 1));
}
