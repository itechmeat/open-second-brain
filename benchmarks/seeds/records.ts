/**
 * Writes the records of a synthetic store. Ids, clocks and order follow
 * from the seed and the time given, so one seed gives equal bytes.
 */
import { closeSync, mkdirSync, openSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

import { bodyChecksum, type RecordBody } from "../../src/core/store-engine/index.ts";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** The machine the synthetic history comes from. */
export const SEED_DEVICE = "5eedb16b";
export const SEED_AGENT = "dev-agent";
const FLUSH_AT = 1 << 20;

/** A generator of numbers in [0, 1) that a seed determines (mulberry32). */
export function seededNumbers(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

interface Shard {
  readonly file: number;
  text: string;
}

export interface Labels {
  readonly scope?: string;
  readonly topic?: string;
}

export class RecordWriter {
  readonly #random: () => number;
  readonly #shards = new Map<string, Shard>();
  readonly #clocks = new Map<number, number>();
  #written = 0;

  constructor(
    readonly store: string,
    seed: number,
    readonly startedAt: number,
  ) {
    this.#random = seededNumbers(seed);
    const identity = `${JSON.stringify({ store_id: this.id(startedAt), format: 1 })}\n`;
    for (const partition of ["shared", "private"]) {
      mkdirSync(join(store, partition), { recursive: true, mode: 0o700 });
      writeFileSync(join(store, partition, "store.json"), identity, { mode: 0o600 });
    }
  }

  /** Characters of records so far; they are ASCII, so also bytes. */
  get written(): number {
    return this.#written;
  }

  random(): number {
    return this.#random();
  }

  /** An id of the store's grammar for the moment `at`. */
  id(at: number): string {
    let time = "";
    for (let rest = at, i = 0; i < 10; i += 1, rest = Math.floor(rest / 32)) {
      time = ALPHABET[rest % 32]! + time;
    }
    let tail = "";
    for (let i = 0; i < 16; i += 1) tail += ALPHABET[Math.floor(this.#random() * 32)]!;
    return time + tail;
  }

  /** Appends one record to `stream`, as `shared/log` or `shared/ledgers/continuity`. */
  append(stream: string, at: number, kind: string, body: RecordBody, labels: Labels = {}): void {
    const counter = (this.#clocks.get(at) ?? -1) + 1;
    this.#clocks.set(at, counter);
    const line = `${JSON.stringify({
      v: 1,
      id: this.id(at),
      hlc: `${at}.${counter}`,
      device: SEED_DEVICE,
      agent: SEED_AGENT,
      kind,
      scope: labels.scope ?? null,
      topic: labels.topic ?? null,
      sum: bodyChecksum(body),
      body,
    })}\n`;
    const month = new Date(at).toISOString().slice(0, 7);
    const path = join(this.store, stream, SEED_DEVICE, `${month}.jsonl`);
    let shard = this.#shards.get(path);
    if (shard === undefined) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      shard = { file: openSync(path, "a", 0o600), text: "" };
      this.#shards.set(path, shard);
    }
    shard.text += line;
    this.#written += line.length;
    if (shard.text.length >= FLUSH_AT) {
      writeSync(shard.file, shard.text);
      shard.text = "";
    }
  }

  close(): void {
    for (const { file, text } of this.#shards.values()) {
      if (text !== "") writeSync(file, text);
      closeSync(file);
    }
    this.#shards.clear();
  }
}
