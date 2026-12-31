/** The number of tools a server lists, by server and profile. */
import type { Metric } from "../lib/parts.ts";
import { readToolLists } from "../lib/tool-lists.ts";

export default {
  dimension: "cost",
  title: "Listed tools by server and profile",
  unit: "tools",
  stores: ["small"],
  async measure({ brain }) {
    const lists = await readToolLists(await brain("small"));
    return lists.map(({ name, tools }) => ({ name, value: tools.length }));
  },
} satisfies Metric;
