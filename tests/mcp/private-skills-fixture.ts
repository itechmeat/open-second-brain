/** A brain with a folder for skills, kept as files or in the store, for the private skill tests. */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { TransportReach } from "../../src/core/paths/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { makeLaneEnv } from "../core/lanes/fixtures/lane-env.ts";

export type Args = Record<string, unknown>;

export const secret = (name: string, more = ""): string =>
  `---\nname: ${name}\nvisibility: private\n${more}---\n\nHidden body.\n`;
export const open = (name: string, more = ""): string =>
  `---\nname: ${name}\ndescription: Open.\n${more}---\n\nOpen body.\n`;

export interface SkillBrain {
  readonly root: string;
  readonly vault: string;
  readonly configPath: string;
  /** The folder of the skills, which is another one once the brain is in the store. */
  readonly skills: string;
  readonly cleanup: (() => void) | undefined;
}

export function skillBrain(
  mode: "files" | "store",
  mkTemp: (prefix: string) => string,
): SkillBrain {
  let made: SkillBrain;
  if (mode === "store") {
    const lane = makeLaneEnv("store", "o2b-skill-ways-store-");
    made = {
      root: lane.env.parent,
      vault: lane.vault,
      configPath: lane.env.configPath,
      skills: join(lane.vault, "skills"),
      cleanup: () => lane.cleanup(),
    };
  } else {
    const root = mkTemp("o2b-skill-ways-");
    const vault = join(root, "vault");
    const configPath = join(root, "config.yaml");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
    writeFileSync(configPath, `vault: ${vault}\n`);
    made = { root, vault, configPath, skills: join(vault, "Brain", "skills"), cleanup: undefined };
  }
  mkdirSync(join(made.vault, "notes"), { recursive: true });
  mkdirSync(made.skills, { recursive: true });
  return made;
}

/** The whole answer of one tool call, as text. */
export async function callTool(
  at: Pick<SkillBrain, "vault" | "configPath">,
  reach: TransportReach,
  name: string,
  args: Args,
): Promise<string> {
  const { vault, configPath } = at;
  return JSON.stringify(
    await new MCPServer({ vault, configPath, repoRoot: null }, { reach }).handleRequest({
      jsonrpc: JSONRPC_VERSION,
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  );
}
