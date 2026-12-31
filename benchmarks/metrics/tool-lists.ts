/** The characters of the tool definitions a server lists, by server and profile. */
import type { Metric } from "../lib/parts.ts";
import { readToolLists } from "../lib/tool-lists.ts";

export default {
  dimension: "cost",
  title: "Tool definitions by server and profile",
  unit: "characters",
  stores: ["small"],
  async measure({ brain }) {
    const lists = await readToolLists(await brain("small"));
    return lists.map(({ name, tools }) => ({
      name,
      value: tools.reduce((sum, tool) => sum + JSON.stringify(tool).length, 0),
    }));
  },
} satisfies Metric;
