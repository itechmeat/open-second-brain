/**
 * Two vaults that differ by private entries only, and the complete answers
 * of the server over both. Below local reach a private entry has to answer
 * as an absent one, so the comparison is of whole answers: a count, an
 * order, a verdict or a finding that moves with the entry is a difference.
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import {
  buildReachLogFixture,
  maskVolatile,
  type ReachLogFixture,
  reachServer,
} from "./reach-log-fixture.ts";

/** The frontmatter line that reserves a page against remote reads. */
export const PRIVATE_LINE = "visibility: [private]";

/** Pages by vault-relative path. */
export type Pages = Readonly<Record<string, string>>;

export interface PrivateEntryPair {
  readonly withEntry: ReachLogFixture;
  readonly withoutEntry: ReachLogFixture;
  remove(): void;
}

function writePages(vault: string, pages: Pages): void {
  for (const [rel, text] of Object.entries(pages)) {
    const path = join(vault, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, "utf8");
  }
}

/** The two vaults: `shared` in both, `reserved` in the first alone. */
export function privateEntryPair(shared: Pages, reserved: Pages): PrivateEntryPair {
  const build = (pages: ReadonlyArray<Pages>): ReachLogFixture => {
    const fixture = buildReachLogFixture(mkdtempSync(join(tmpdir(), "o2b-private-pair-")), false);
    for (const set of pages) writePages(fixture.vault, set);
    return fixture;
  };
  const withEntry = build([shared, reserved]);
  const withoutEntry = build([shared]);
  return {
    withEntry,
    withoutEntry,
    remove() {
      for (const { base } of [withEntry, withoutEntry]) {
        rmSync(base, { recursive: true, force: true });
      }
    },
  };
}

/** One tool's whole structured answer, volatile values masked. */
export async function toolAnswer(
  fixture: ReachLogFixture,
  tool: string,
  args: Record<string, unknown> = {},
  local = false,
): Promise<string> {
  const server = reachServer(fixture, local ? TRANSPORT_REACH.local : undefined);
  const result = (await server.callTool(tool, args)) as { structuredContent?: unknown };
  return maskVolatile(fixture, result.structuredContent ?? result);
}

/** The remote answers of one tool over both vaults. */
export async function remoteAnswers(
  pair: PrivateEntryPair,
  tool: string,
  args: Record<string, unknown> = {},
): Promise<{ readonly withEntry: string; readonly withoutEntry: string }> {
  return {
    withEntry: await toolAnswer(pair.withEntry, tool, args),
    withoutEntry: await toolAnswer(pair.withoutEntry, tool, args),
  };
}

const page = (fields: ReadonlyArray<string>, body: string): string =>
  ["---", ...fields, "---", "", body, ""].join("\n");

const reservedLine = (reserved: boolean): string[] => (reserved ? [PRIVATE_LINE] : []);

export interface RecordPageOptions {
  readonly reserved?: boolean;
  readonly topic?: string;
  readonly principle?: string;
  readonly createdAt?: string;
  readonly body?: string;
}

/** A signal page. */
export function signalPage(id: string, opts: RecordPageOptions = {}): string {
  return page(
    [
      "kind: brain-signal",
      `id: ${id}`,
      ...reservedLine(opts.reserved === true),
      `created_at: ${opts.createdAt ?? "2026-05-01T00:00:00Z"}`,
      "tags: []",
      `topic: ${opts.topic ?? id}`,
      "signal: positive",
      "agent: tester",
      `principle: ${opts.principle ?? `Do ${id}.`}`,
    ],
    opts.body ?? "Body.",
  );
}

/** A confirmed preference page. */
export function preferencePage(id: string, opts: RecordPageOptions = {}): string {
  return page(
    [
      "kind: brain-preference",
      `id: ${id}`,
      ...reservedLine(opts.reserved === true),
      `created_at: ${opts.createdAt ?? "2026-05-01T00:00:00Z"}`,
      "unconfirmed_until: 2026-05-08T00:00:00Z",
      "tags: []",
      `topic: ${opts.topic ?? id}`,
      `principle: ${opts.principle ?? `Rule ${id}.`}`,
      "_status: confirmed",
      "_confirmed_at: 2026-05-02T00:00:00Z",
      "_applied_count: 1",
      "_violated_count: 0",
      "_last_evidence_at: 2026-05-02T00:00:00Z",
      "_confidence: high",
      "_confidence_value: 0.8",
    ],
    opts.body ?? "Body.",
  );
}

/** A person's entity page. */
export function personPage(id: string, name: string, opts: { reserved?: boolean } = {}): string {
  return page(
    [
      "kind: brain-entity",
      `entity_id: ${id}`,
      ...reservedLine(opts.reserved === true),
      "category: people",
      `name: ${name}`,
      "status: active",
      "created_at: 2026-06-02T12:30:00Z",
      "updated_at: 2026-06-02T12:30:00Z",
    ],
    `# ${name}`,
  );
}

/** A vault note. */
export function notePage(body: string, opts: { reserved?: boolean } = {}): string {
  return opts.reserved === true ? page([PRIVATE_LINE], body) : `${body}\n`;
}
