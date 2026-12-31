/** The tool lists of a build: one for each server of its plugin and each named profile. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { Place } from "./place.ts";
import { readServer, type WireTool } from "./server.ts";

export interface ToolList {
  readonly name: string;
  readonly tools: readonly WireTool[];
}

/** The arguments of each server the plugin of a build declares, by its name. */
export function pluginServers(build: string): Record<string, string[]> {
  const manifest = JSON.parse(readFileSync(join(build, ".claude-plugin/plugin.json"), "utf8")) as {
    readonly mcpServers: Readonly<Record<string, { readonly args: readonly string[] }>>;
  };
  return Object.fromEntries(
    Object.entries(manifest.mcpServers).map(([name, { args }]) => [name, args.slice(1)]),
  );
}

/** The names of the profiles the build knows. */
async function profilesOf(build: string): Promise<string[]> {
  const file = pathToFileURL(join(build, "src/core/serving/tool-profiles.ts")).href;
  const { TOOL_PROFILES } = (await import(file)) as { TOOL_PROFILES: Record<string, unknown> };
  return Object.keys(TOOL_PROFILES);
}

export async function readToolLists(place: Place): Promise<ToolList[]> {
  const starts = [
    ...Object.entries(pluginServers(place.build)).map(([name, args]) => [`server/${name}`, args]),
    ...(await profilesOf(place.build)).map((name) => [`profile/${name}`, ["--tool-profile", name]]),
  ] as Array<[string, string[]]>;
  return Promise.all(
    starts.map(async ([name, args]) => ({ name, tools: (await readServer(place, args)).tools })),
  );
}
