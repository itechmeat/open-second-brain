/**
 * The form `--cycles`: the members of every cycle among files, units
 * and planned modules for the three edge sets, the number of files with
 * no planned module, the proposals, and how many of them the cut list
 * holds. It prints and never gates.
 */

import { cutIdentity } from "./cuts.ts";
import { fileCycles, unitCycles, type EdgeSetName } from "./cycles.ts";
import type { GateInputs } from "./gate.ts";
import { moduleCycles, perEdgeSet, plannedModules, type Proposal } from "./planned.ts";

/** The schema number of the JSON form of `--cycles`. */
export const CYCLES_SCHEMA = 1;

export interface CyclesReport {
  readonly schema: number;
  readonly fileCycles: Readonly<Record<EdgeSetName, string[][]>>;
  readonly unitCycles: Readonly<Record<EdgeSetName, string[][]>>;
  readonly unitCyclesWithFlatRoots: Readonly<Record<EdgeSetName, string[][]>>;
  readonly moduleCycles: Readonly<Record<EdgeSetName, string[][]>>;
  readonly unassignedFiles: number;
  readonly proposals: ReadonlyArray<Proposal>;
  readonly listed: number;
  readonly unlisted: number;
}

/** Build the `--cycles` report of a run whose catalogue could be read. */
export function buildCyclesReport(inputs: GateInputs): CyclesReport {
  const { graph } = inputs;
  const cuts = inputs.cuts!;
  const planned = plannedModules(graph, inputs.catalogue!);
  const listed = new Set(cuts.tree.entries.map(cutIdentity));
  return {
    schema: CYCLES_SCHEMA,
    fileCycles: perEdgeSet((set) => fileCycles(graph, set)),
    unitCycles: perEdgeSet((set) => unitCycles(graph, set)),
    unitCyclesWithFlatRoots: perEdgeSet((set) =>
      unitCycles(graph, set, { includeFlatRoots: true }),
    ),
    moduleCycles: perEdgeSet((set) => moduleCycles(graph, planned.moduleOf, set)),
    unassignedFiles: graph.files.filter((file) => !planned.moduleOf.has(file.path)).length,
    proposals: cuts.proposals.map((proposal) => ({
      level: proposal.level,
      set: proposal.set,
      from: proposal.from,
      to: proposal.to,
    })),
    listed: cuts.tree.entries.length,
    unlisted: cuts.proposals.filter((proposal) => !listed.has(cutIdentity(proposal))).length,
  };
}

/** The JSON form: two-space indentation and a final line feed. */
export function renderCyclesJson(report: CyclesReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

const CYCLE_KEYS = ["fileCycles", "unitCycles", "unitCyclesWithFlatRoots", "moduleCycles"] as const;

/**
 * The text form: per cycle key and edge set the number of cycles and one
 * line per cycle with its members, then the proposals, one per line.
 */
export function renderCyclesText(report: CyclesReport): string {
  const lines: string[] = [];
  for (const key of CYCLE_KEYS) {
    for (const [set, cycles] of Object.entries(report[key])) {
      lines.push(`${key}.${set}: ${cycles.length}`);
      for (const [index, members] of cycles.entries()) {
        lines.push(`${key}.${set}.${index + 1}: ${members.join(" ")}`);
      }
    }
  }
  lines.push(`unassignedFiles: ${report.unassignedFiles}`);
  lines.push(`proposals: ${report.proposals.length}`);
  for (const proposal of report.proposals) {
    lines.push(`proposal: ${proposal.level} ${proposal.set} ${proposal.from} -> ${proposal.to}`);
  }
  lines.push(`listed: ${report.listed}`);
  lines.push(`unlisted: ${report.unlisted}`);
  return `${lines.join("\n")}\n`;
}
