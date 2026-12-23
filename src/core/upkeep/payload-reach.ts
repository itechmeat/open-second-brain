/**
 * Whether a caller at remote reach may read a payload, and the reading of
 * the refs a payload or a ledger row holds, which the scan of the store
 * (`payload-inventory.ts`) shares. A remote read needs the ledger and the
 * payload store only, so it loads this file and not the scan.
 */

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { continuityLogDir } from "../audit/continuity/store.ts";
import { mayHoldPayloadRef, PAYLOAD_REF_RE } from "../brain/payload-registry.ts";
import { payloadPath } from "../state/machine-state-paths.ts";

/**
 * May a caller at remote reach read the payload `sha256`?
 *
 * Only when a non-private session turn references it, directly or through
 * a chain of payloads that starts at one - see `payload-inventory.ts`. Reads
 * the continuity ledger and the payload store only.
 */
export function isPayloadRemotelyReadable(vault: string, sha256: string): boolean {
  const granted = new Set<string>();
  const queue: string[] = [];
  const dir = continuityLogDir(vault);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    names = [];
  }
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    let text: string;
    try {
      if (!lstatSync(join(dir, name)).isFile()) continue;
      text = readFileSync(join(dir, name), "utf8");
    } catch {
      continue;
    }
    if (!mayHoldPayloadRef(text)) continue;
    for (const line of text.split("\n")) {
      if (!mayHoldPayloadRef(line) || !continuityRowIsShareable(line)) continue;
      for (const ref of distinctRefs(line)) {
        if (!granted.has(ref)) {
          granted.add(ref);
          queue.push(ref);
        }
      }
    }
  }
  while (queue.length > 0) {
    if (granted.has(sha256)) return true;
    for (const child of payloadRefsInside(vault, queue.shift()!)) {
      if (!granted.has(child)) {
        granted.add(child);
        queue.push(child);
      }
    }
  }
  return granted.has(sha256);
}

/** Why a read failed, without the absolute path a system message carries. */
export function readFailure(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return `it could not be read (${code ?? (err instanceof Error ? err.name : "unknown error")})`;
}

/** The payloads the stored payload `sha256` names; one that is gone names none. */
export function payloadRefsInside(
  vault: string,
  sha256: string,
  configPath?: string,
  miss?: (reason: string) => void,
): ReadonlyArray<string> {
  let text: string;
  try {
    text = readFileSync(payloadPath(vault, sha256, configPath), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== "ENOENT") miss?.(readFailure(err));
    return [];
  }
  const out = new Set<string>();
  for (const match of text.matchAll(PAYLOAD_REF_RE)) {
    if (match[1] !== sha256) out.add(match[1]!);
  }
  return [...out];
}

/** The payloads `text` names, each once. */
export function distinctRefs(text: string): ReadonlySet<string> {
  return new Set([...text.matchAll(PAYLOAD_REF_RE)].map((match) => match[1]!));
}

/** A ledger row that grants remote reads: a parseable, non-private session turn. */
export function continuityRowIsShareable(line: string): boolean {
  try {
    const row = JSON.parse(line) as { private?: unknown; kind?: unknown };
    return row.kind === "session_turn" && row.private !== true;
  } catch {
    return false;
  }
}
