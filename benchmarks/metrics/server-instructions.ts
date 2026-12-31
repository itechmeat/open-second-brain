/**
 * The characters of the instructions a server gives, by scope and host.
 * A host may show the model less than it is given.
 */
import type { Metric } from "../lib/parts.ts";
import { readServer } from "../lib/server.ts";

const SCOPES = ["full", "writer", "catalog"];
const HOSTS = ["claude-code", "codex", "generic"];

export default {
  dimension: "cost",
  title: "Server instructions by scope and host",
  unit: "characters",
  stores: ["small"],
  async measure({ brain }) {
    const place = await brain("small");
    return Promise.all(
      SCOPES.flatMap((scope) =>
        HOSTS.map(async (host) => {
          const { instructions } = await readServer(place, ["--scope", scope, "--harness", host]);
          return { name: `${scope}/${host}`, value: instructions.length };
        }),
      ),
    );
  },
} satisfies Metric;
