/**
 * The cut list, `boundaries/cycle-cuts.jsonl`: the import edges to
 * remove so that the cycles end, made once from the proposals of the
 * tree and only shrinking after that.
 *
 * One entry per line, `{"level","set","from","to"}` in that order and
 * with no white space; its identity is its level and its two files. The
 * gate holds every entry to the proposals of the tree; the update keeps
 * the entries that are still proposals, relabels them, and with a base
 * transfers an entry to the edge that succeeds it after a move.
 */

import type { EdgeSetName } from "./cycles.ts";
import type { Finding } from "./gate.ts";
import { compareProposals, type CutLevel, type Proposal } from "./planned.ts";
import { CUTS_LINE } from "./recording.ts";
import { CUTS_PATH, joinLines, normaliseText, splitLines, type BoundariesStore } from "./store.ts";
import { matchSuccessors, type Movable, type Succession } from "./successors.ts";

export { CUTS_PATH };

const LEVELS: ReadonlySet<string> = new Set<CutLevel>(["file", "module"]);
const SETS: ReadonlySet<string> = new Set<EdgeSetName>(["all", "runTime", "value"]);
const KEYS = ["level", "set", "from", "to"];

export interface CutsRead {
  readonly exists: boolean;
  readonly entries: ReadonlyArray<Proposal>;
  readonly defects: ReadonlyArray<string>;
  readonly unreadable: boolean;
}

/** The canonical line of an entry. */
export function serializeCut(entry: Proposal): string {
  return JSON.stringify({ level: entry.level, set: entry.set, from: entry.from, to: entry.to });
}

/** The entry a line holds, or `null` when it is not the canonical line of an entry. */
export function parseCutLine(line: string): Proposal | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== KEYS.length || keys.some((key, index) => key !== KEYS[index])) return null;
  const { level, set, from, to } = record;
  if (typeof level !== "string" || !LEVELS.has(level)) return null;
  if (typeof set !== "string" || !SETS.has(set)) return null;
  if (typeof from !== "string" || from === "" || typeof to !== "string" || to === "") return null;
  const entry = { level, set, from, to } as Proposal;
  return serializeCut(entry) === line ? entry : null;
}

/** The identity of an entry or a proposal: level and the two files. */
export function cutIdentity(entry: Proposal): string {
  return `${entry.level}\u0000${entry.from}\u0000${entry.to}`;
}

/** Read the cut list of a store, tolerantly. */
export function readCuts(store: BoundariesStore): CutsRead {
  const raw = store.raw.get(CUTS_PATH);
  if (raw === undefined) return { exists: false, entries: [], defects: [], unreadable: false };
  const text = normaliseText(raw);
  if (text === null) {
    return {
      exists: true,
      entries: [],
      defects: ["holds a bare carriage return"],
      unreadable: true,
    };
  }
  const defects: string[] = [];
  let unreadable = false;
  const { lines, finalLineFeed } = splitLines(text);
  if (lines.length === 0) defects.push("holds no entry");
  if (!finalLineFeed) defects.push("has no final line feed");
  const entries: Proposal[] = [];
  for (const [index, line] of lines.entries()) {
    const entry = parseCutLine(line);
    if (entry === null) {
      defects.push(`line ${index + 1} is no entry`);
      unreadable = true;
    } else {
      entries.push(entry);
    }
  }
  if (new Set(entries.map(cutIdentity)).size !== entries.length)
    defects.push("holds an identity twice");
  if (
    entries.some((entry, index) => index > 0 && compareProposals(entries[index - 1]!, entry) > 0)
  ) {
    defects.push("holds its lines out of order");
  }
  return { exists: true, entries, defects, unreadable };
}

/** What the cut list of a run is compared with. */
export interface CutsInputs {
  readonly proposals: ReadonlyArray<Proposal>;
  readonly tree: CutsRead;
  readonly treeLines: ReadonlySet<string>;
  /** The cut list and the lines of the base, only with a base. */
  readonly base: { readonly cuts: CutsRead; readonly lines: ReadonlySet<string> } | null;
  readonly succession: Succession | null;
}

interface Movement extends Movable {
  readonly entry: Proposal;
}

function movable(entry: Proposal): Movement {
  return {
    entry,
    group: entry.level,
    file: entry.from,
    target: entry.to,
    external: false,
    count: null,
  };
}

/** The base entry each current proposal inherits after a move, by identity. */
function successors(inputs: CutsInputs): Map<string, Proposal> {
  if (inputs.base === null || inputs.succession === null || !inputs.base.lines.has(CUTS_LINE)) {
    return new Map();
  }
  const current = new Set(inputs.proposals.map(cutIdentity));
  const baseIds = new Set(inputs.base.cuts.entries.map(cutIdentity));
  const vanished = inputs.base.cuts.entries.filter((entry) => !current.has(cutIdentity(entry)));
  const fresh = inputs.proposals.filter((proposal) => !baseIds.has(cutIdentity(proposal)));
  const pairs = matchSuccessors(vanished.map(movable), fresh.map(movable), inputs.succession);
  return new Map([...pairs].map(([item, old]) => [cutIdentity(item.entry), old.entry]));
}

function describe(entry: Proposal): string {
  return `the ${entry.level} cut ${entry.from} -> ${entry.to}`;
}

/** The findings of the cut list: malformed, stale and grown entries; the lines are the gate's. */
export function cutsFindings(inputs: CutsInputs): Finding[] {
  const findings: Finding[] = inputs.tree.defects.map((detail) => ({
    class: "malformed",
    rule: null,
    path: CUTS_PATH,
    detail,
  }));
  const finding = (cls: Finding["class"], detail: string): void => {
    findings.push({ class: cls, rule: null, path: CUTS_PATH, detail });
  };
  const proposed = new Map(inputs.proposals.map((proposal) => [cutIdentity(proposal), proposal]));
  for (const entry of inputs.tree.entries) {
    const proposal = proposed.get(cutIdentity(entry));
    if (proposal === undefined) finding("stale", `${describe(entry)} is no proposal`);
    else if (proposal.set !== entry.set) {
      finding(
        "stale",
        `${describe(entry)} is labelled ${entry.set}, its edge set is ${proposal.set}`,
      );
    }
  }
  if (inputs.base !== null && inputs.base.lines.has(CUTS_LINE)) {
    // A missing `cuts` line that the base holds is grown by the rule of permanent lines.
    const baseIds = new Set(inputs.base.cuts.entries.map(cutIdentity));
    const inherited = successors(inputs);
    for (const entry of inputs.tree.entries) {
      const id = cutIdentity(entry);
      if (!baseIds.has(id) && !inherited.has(id)) {
        finding("grown", `${describe(entry)} has no entry in the base it follows from`);
      }
    }
  }
  return findings;
}

/**
 * The text of the cut list the update writes, or `null` when it holds
 * no entry. Without the `cuts` line in the tree and in the base every
 * proposal is listed; with it in either,
 * the entries that are still proposals, relabelled, and with a base the
 * entries that follow a move.
 */
export function updatedCuts(inputs: CutsInputs): string | null {
  let listed: Proposal[];
  const recorded = inputs.treeLines.has(CUTS_LINE) || (inputs.base?.lines.has(CUTS_LINE) ?? false);
  if (!recorded) {
    listed = [...inputs.proposals];
  } else {
    const kept = new Set(inputs.tree.entries.map(cutIdentity));
    const inherited = successors(inputs);
    listed = inputs.proposals.filter((proposal) => {
      const id = cutIdentity(proposal);
      return kept.has(id) || inherited.has(id);
    });
  }
  const lines = listed.toSorted(compareProposals).map(serializeCut);
  return lines.length === 0 ? null : joinLines(lines);
}

/** The `cuts` key of the report: listed entries per level, and proposals that are not listed. */
export interface CutFigures {
  readonly listed: number;
  readonly module: number;
  readonly file: number;
  readonly unlisted: number;
}

export function cutFigures(proposals: ReadonlyArray<Proposal>, tree: CutsRead): CutFigures {
  const listed = new Set(tree.entries.map(cutIdentity));
  return {
    listed: tree.entries.length,
    module: tree.entries.filter((entry) => entry.level === "module").length,
    file: tree.entries.filter((entry) => entry.level === "file").length,
    unlisted: proposals.filter((proposal) => !listed.has(cutIdentity(proposal))).length,
  };
}
