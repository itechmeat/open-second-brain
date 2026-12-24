/**
 * Replay of the kept store-append traces against the door (design
 * Decision 6; `verification/store-append/mapping.md`): every action of
 * every trace drives the public door or a file delivery, and after every
 * door step the observable facts (shard lines, blobs, durable clock,
 * ack stamps, views, floors) are compared with the trace state. Model
 * sub-steps inside one append call are compared only by their
 * unobservability: the store does not change across them.
 */
import { describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { sha256Hex } from "../../../src/core/integrity/index.ts";
import { BLOB_REF_BYTES_KEY, BLOB_REF_KEY } from "../../../src/core/store-engine/index.ts";
import {
  appendRecords,
  createStoreResources,
  observedClockFloor,
  openStore,
  parseHlc,
  readShard,
  readStreamRecords,
  type StoreHandle,
  type StoreResources,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  initDoor,
  line as peerLineText,
  recordId,
  STORE_A,
  writeContext,
  type Place,
} from "../../contract/store-door/fixtures.ts";
import { TRACES_DIR } from "./traces.ts";

const mkTemp = tempDirs();
/** One model time unit in milliseconds: half a day, so two units are the drift bound. */
const SCALE = 43_200_000;
const DEV = "dev-a";
const PEER = "dev-peer";

type Json = Record<string, unknown>;

function num(value: unknown): number {
  return Number((value as Json)["#bigint"]);
}
function setOf(value: unknown): unknown[] {
  const set = (value as Json)["#set"];
  return Array.isArray(set) ? set : [];
}
function stampOf(value: unknown): { p: number; c: number } {
  const stamp = value as Json;
  return { p: num(stamp["p"]), c: num(stamp["c"]) };
}
interface TraceLine {
  readonly occ: number;
  readonly dev: string;
  readonly part: string;
  readonly payload: string;
  readonly blob: boolean;
  readonly stamp: { p: number; c: number };
}
function lineOf(value: unknown): TraceLine {
  const line = value as Json;
  return {
    occ: num(line["occ"]),
    dev: String(line["dev"]),
    part: String(line["part"]),
    payload: String(line["payload"]),
    blob: line["blob"] === true,
    stamp: stampOf(line["stamp"]),
  };
}
interface TraceAck {
  readonly occ: number;
  readonly writer: number;
  readonly stamp: { p: number; c: number };
  readonly wallAt: number;
}
function ackOf(value: unknown): TraceAck {
  const ack = value as Json;
  return {
    occ: num(ack["occ"]),
    writer: num(ack["writer"]),
    stamp: stampOf(ack["stamp"]),
    wallAt: num(ack["wallAt"]),
  };
}

interface TraceState {
  readonly action: string;
  readonly picks: Json;
  readonly disk: Json;
  readonly ws: Map<number, Json>;
  readonly hist: Json;
}

function stateOf(raw: Json): TraceState {
  const disk = Object.values(raw).find(
    (v) => typeof v === "object" && v !== null && "lines" in (v as Json),
  ) as Json;
  const hist = Object.values(raw).find(
    (v) => typeof v === "object" && v !== null && "acks" in (v as Json),
  ) as Json;
  const wsRaw = Object.values(raw).find(
    (v) => typeof v === "object" && v !== null && "#map" in (v as Json),
  ) as Json;
  const ws = new Map<number, Json>();
  for (const [key, value] of wsRaw["#map"] as Array<[unknown, Json]>) {
    ws.set(num(key), value);
  }
  const picks: Json = {};
  for (const [name, pick] of Object.entries(raw["mbt::nondetPicks"] as Json)) {
    const tagged = pick as Json;
    picks[name] = tagged["tag"] === "Some" ? tagged["value"] : null;
  }
  return { action: String(raw["mbt::actionTaken"]), picks, disk, ws, hist };
}

function loadTrace(file: string): TraceState[] {
  const doc = JSON.parse(readFileSync(join(TRACES_DIR, file), "utf8")) as Json;
  return (doc["states"] as Json[]).map(stateOf);
}

function monthOf(physicalMs: number): string {
  return new Date(physicalMs).toISOString().slice(0, 7);
}

function shardRel(dev: string, physicalMs: number): string {
  return `events/${dev}/${monthOf(physicalMs)}.jsonl`;
}

/** The door-observable store facts at one moment. */
interface DoorFacts {
  readonly lines: string[];
  readonly blobs: string[];
  readonly durable: string;
}

function doorFacts(where: Place, idToOcc: ReadonlyMap<string, number>): DoorFacts {
  const lines: string[] = [];
  const blobs: string[] = [];
  for (const partition of ["shared", "private"] as const) {
    const partRoot = join(where.root, partition);
    const eventsDir = join(partRoot, "events");
    if (existsSync(eventsDir)) {
      for (const dev of readdirSync(eventsDir).toSorted()) {
        const devDir = join(eventsDir, dev);
        if (!existsSync(devDir) || !readdirSync(devDir).length) continue;
        for (const file of readdirSync(devDir).toSorted()) {
          const text = readFileSync(join(devDir, file), "utf8");
          for (const rawLine of text.split("\n")) {
            if (rawLine.trim() === "") continue;
            let record: Json;
            try {
              record = JSON.parse(rawLine) as Json;
            } catch {
              continue;
            }
            const occ = idToOcc.get(String(record["id"]));
            if (occ === undefined) continue;
            const stamp = parseHlc(String(record["hlc"]))!;
            const body = record["body"] as Json;
            const blob = "$blob" in body;
            const payloadText = blob
              ? ""
              : String((body["text"] as string | undefined) ?? body["payload"] ?? "");
            lines.push(
              `${partition}|${String(record["device"])}|${occ}|${stamp.physical / SCALE}.${stamp.counter}|${blob ? "blob" : payloadText}`,
            );
          }
        }
      }
    }
    const blobDir = join(partRoot, "blobs");
    if (existsSync(blobDir)) {
      for (const name of readdirSync(blobDir))
        if (!name.startsWith(".")) blobs.push(`${partition}|${name}`);
    }
  }
  const clockPath = join(where.storesStateDir, STORE_A, "clock", `${DEV}.json`);
  let durable = "0.0";
  if (existsSync(clockPath)) {
    const parsed = parseHlc((JSON.parse(readFileSync(clockPath, "utf8")) as Json)["hlc"] as string);
    if (parsed !== null) durable = `${parsed.physical / SCALE}.${parsed.counter}`;
  }
  return { lines: lines.toSorted(), blobs: blobs.toSorted(), durable };
}

function traceFacts(state: TraceState): { lines: string[]; durable: string; blobCount: number } {
  const format = (value: unknown) => {
    const line = lineOf(value);
    return `${line.part}|${line.dev === "local" ? DEV : PEER}|${line.occ}|${line.stamp.p}.${line.stamp.c}|${line.blob ? "blob" : line.payload}`;
  };
  const lines = [
    ...setOf(state.disk["lines"]).map(format),
    ...setOf(state.disk["gotLines"]).map(format),
  ];
  const durable = stampOf(state.disk["durable"]);
  return {
    lines: lines.toSorted(),
    durable: `${durable.p}.${durable.c}`,
    blobCount: setOf(state.disk["blobs"]).length + setOf(state.disk["gotBlobs"]).length,
  };
}

interface WriterRuntime {
  readonly resources: StoreResources;
  readonly nowCell: { ms: number };
  readonly idQueue: number[];
  handle: StoreHandle | null;
}

describe("the kept traces replay against the door", () => {
  const files = [
    "concurrentStamps-takeover.itf.json",
    "concurrentStamps-witness.itf.json",
    "pendingBody-witness.itf.json",
    "replyOrder-witness.itf.json",
    "restartStamps-witness.itf.json",
    "unheldBatch-witness.itf.json",
  ];

  for (const file of files) {
    test(file, () => {
      const trace = loadTrace(file);
      const base = mkTemp(`o2b-replay-${file.replace(".itf.json", "")}-`);
      const where: Place = {
        root: join(base, "store"),
        storesStateDir: join(base, "state", "stores"),
      };
      const peerWhere: Place = {
        root: join(base, "peer-store"),
        storesStateDir: join(base, "peer-state", "stores"),
      };
      const held = setOf(trace[0]!.disk["held"]).map(String) as Array<"shared" | "private">;
      initDoor(where, { partitions: held, storeId: STORE_A });
      initDoor(peerWhere, { storeId: STORE_A });

      // Every occ the trace names, with its record id.
      const idToOcc = new Map<string, number>();
      const noteOcc = (occ: number) => idToOcc.set(recordId(occ), occ);
      for (const state of trace) {
        for (const value of setOf(state.disk["lines"])) noteOcc(lineOf(value).occ);
        for (const value of setOf(state.hist["acks"])) noteOcc(ackOf(value).occ);
        const r = state.picks["r"] as Json | null;
        if (r !== null && typeof r === "object" && "occ" in r) noteOcc(num(r["occ"]));
        const l = state.picks["l"] as Json | null;
        if (l !== null && typeof l === "object" && "occ" in l) noteOcc(num(l["occ"]));
      }

      const writers = new Map<number, WriterRuntime>();
      const peerLines = new Map<
        number,
        { readonly text: string; readonly part: string; readonly stamp: { p: number; c: number } }
      >();
      const ackStamps: string[] = [];
      let lastFacts: DoorFacts | null = null;

      const writerOf = (w: number): WriterRuntime => {
        let runtime = writers.get(w);
        if (runtime !== undefined) return runtime;
        const idQueue: number[] = [];
        for (const state of trace) {
          for (const value of setOf(state.hist["acks"])) {
            const ack = ackOf(value);
            if (ack.writer === w && !idQueue.includes(ack.occ)) idQueue.push(ack.occ);
          }
        }
        idQueue.sort((a, b) => {
          const stamp = (occ: number) => {
            for (const state of trace)
              for (const value of setOf(state.hist["acks"])) {
                const ack = ackOf(value);
                if (ack.occ === occ) return ack.stamp.p * 1000 + ack.stamp.c;
              }
            return 0;
          };
          return stamp(a) - stamp(b);
        });
        runtime = { resources: createStoreResources(), nowCell: { ms: 0 }, idQueue, handle: null };
        writers.set(w, runtime);
        return runtime;
      };
      const handleOf = (w: number): StoreHandle => {
        const runtime = writerOf(w);
        if (runtime.handle === null) {
          const context = writeContext(where, {
            resources: runtime.resources,
            now: () => runtime.nowCell.ms,
          });
          runtime.handle = openStore({
            ...context,
            nextRecordId: () => recordId(runtime.idQueue.shift() ?? 0),
          });
        }
        return runtime.handle;
      };
      let interleaved = false;
      const pendingGroups = new Set<number>();
      const compareFacts = (state: TraceState, mode: "exact" | "final" | "mid" = "exact") => {
        const facts = doorFacts(where, idToOcc);
        const expected = traceFacts(state);
        const strip = (lines: string[]) =>
          mode === "exact"
            ? lines
            : lines.map((l) =>
                l
                  .split("|")
                  .filter((_, i) => i !== 3)
                  .join("|"),
              );
        expect(strip(facts.lines)).toEqual(strip(expected.lines));
        // Where writers' sub-steps interleave, the door reserves in
        // appendLine order, so its durable stamp trails the trace's by
        // the interleaved reservation: compare the trace's ack maximum.
        const ackMax = setOf(state.hist["acks"])
          .map(ackOf)
          .reduce((best, ack) => {
            const text = `${ack.stamp.p}.${ack.stamp.c}`;
            return best === "0.0" ||
              ack.stamp.p * 1000 + ack.stamp.c >
                Number(best.split(".")[0]) * 1000 + Number(best.split(".")[1]!)
              ? text
              : best;
          }, "0.0");
        const doorMax = ackStamps.toSorted().at(-1) ?? "0.0";
        expect(facts.durable).toBe(
          mode === "exact" ? expected.durable : mode === "final" ? ackMax : doorMax,
        );
        expect(facts.blobs.filter((b) => !b.includes("FORMAT"))).toHaveLength(expected.blobCount);
        lastFacts = facts;
        return facts;
      };

      for (const [index, state] of trace.entries()) {
        const action = state.action;
        if (action === "init") {
          compareFacts(state);
          continue;
        }
        if (action === "peerWrite") {
          const r = state.picks["r"] as Json;
          const occ = num(r["occ"]);
          const stamp = stampOf(r["stamp"]);
          const payload = String(r["payload"]);
          const spill = r["spill"] === true;
          const text = spill ? payload.repeat(20_000) : payload;
          const built = JSON.parse(
            peerLineText({
              device: PEER,
              physical: stamp.p * SCALE,
              counter: stamp.c,
              id: occ,
              body: { text },
            }),
          ) as Record<string, unknown>;
          if (spill) {
            built["body"] = {
              [BLOB_REF_KEY]: built["sum"],
              [BLOB_REF_BYTES_KEY]: Buffer.byteLength(text, "utf8"),
            };
          }
          const lineText = `${JSON.stringify(built)}\n`;
          peerLines.set(occ, { text: lineText, part: "shared", stamp });
          const rel = shardRel(PEER, stamp.p * SCALE);
          const path = join(peerWhere.root, "shared", ...rel.split("/"));
          mkdirSync(dirname(path), { recursive: true });
          appendFileSync(path, lineText);
          continue;
        }
        if (action === "deliverLine") {
          const l = state.picks["l"] as Json;
          const occ = num(l["occ"]);
          const part = String(l["part"]);
          const peer = peerLines.get(occ)!;
          const rel = shardRel(PEER, peer.stamp.p * SCALE);
          const path = join(where.root, part, ...rel.split("/"));
          mkdirSync(dirname(path), { recursive: true });
          appendFileSync(path, peer.text);
          peerLines.set(occ, { ...peer, part });
          compareFacts(state, interleaved ? "mid" : "exact");
          continue;
        }
        if (action === "deliverBlob") {
          const b = state.picks["b"] as Json;
          const payload = String(b["payload"] ?? "z");
          const text = payload.repeat(20_000);
          const sha = sha256Hex(text);
          const path = join(where.root, "shared", "blobs", sha.slice(0, 2), sha);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, text);
          compareFacts(state, interleaved ? "mid" : "exact");
          continue;
        }
        if (action === "observe") {
          const l = state.picks["l"] as Json;
          const w = num(state.picks["w"]);
          const occ = num(l["occ"]);
          const peer = peerLines.get(occ)!;
          const rel = shardRel(PEER, peer.stamp.p * SCALE);
          readShard(handleOf(w), peer.part as "shared" | "private", rel);
          const floor = observedClockFloor(writerOf(w).resources, {
            root: where.root,
            storesStateDir: where.storesStateDir,
            storeId: STORE_A,
          });
          const expected = stampOf(state.ws.get(w)!["floor"]);
          expect(floor === null ? "0.0" : `${floor.physical / SCALE}.${floor.counter}`).toBe(
            `${expected.p}.${expected.c}`,
          );
          continue;
        }
        if (action === "read") {
          const handle = handleOf(1);
          const read = readStreamRecords(handle, "shared", { stream: "events" });
          const completeOccs = new Set(
            read.records.map((r) => idToOcc.get(r.id)).filter((v) => v !== undefined),
          );
          for (const value of setOf(state.hist["views"])) {
            const view = value as Json;
            const occ = num(view["occ"]);
            if (view["complete"] === true) expect(completeOccs.has(occ)).toBe(true);
            else expect(completeOccs.has(occ)).toBe(false);
            if (view["present"] === false) expect(read.skippedPending).toBe(true);
          }
          compareFacts(state, interleaved ? "mid" : "exact");
          continue;
        }
        if (action === "crash") {
          for (const runtime of writers.values()) {
            runtime.handle?.close();
            runtime.handle = null;
            runtime.resources.close();
          }
          writers.clear();
          continue;
        }
        if (action === "acquire") {
          const w = num(state.picks["w"]);
          if (pendingGroups.size > 0 && !pendingGroups.has(w)) interleaved = true;
          pendingGroups.add(w);
        }
        if (action === "appendLine") {
          pendingGroups.delete(num(state.picks["w"]));
          const w = num(state.picks["w"]);
          const runtime = writerOf(w);
          const before = new Set(traceFacts(trace[index - 1]!).lines);
          const added = traceFacts(state)
            .lines.filter((l) => !before.has(l))
            .map((l) => {
              const [part, , occText, stamps, payloadText] = l.split("|");
              const [p, c] = stamps!.split(".").map(Number);
              return {
                part: part!,
                occ: Number(occText),
                stamp: { p: p!, c: c! },
                payloadText: payloadText!,
              };
            })
            .toSorted((a, b) => a.stamp.p - b.stamp.p || a.stamp.c - b.stamp.c || a.occ - b.occ);
          const acks = setOf(state.hist["acks"])
            .map(ackOf)
            .filter((a) => a.writer === w && added.some((l) => l.occ === a.occ));
          runtime.nowCell.ms = (acks[0]?.wallAt ?? 0) * SCALE;
          const inputs = added.map((l) => ({
            partition: l.part as "shared" | "private",
            stream: "events" as const,
            kind: "note-set",
            agent: "tester",
            body: { text: l.payloadText === "blob" ? "x".repeat(20_000) : l.payloadText },
          }));
          const lastAppendLine = !trace.slice(index + 1).some((s) => s.action === "appendLine");
          const results = appendRecords(handleOf(w), inputs);
          for (const result of results) {
            const stamp = parseHlc(result.record.hlc)!;
            ackStamps.push(`${stamp.physical / SCALE}.${stamp.counter}`);
          }
          const traceStamps = setOf(state.hist["acks"])
            .map(ackOf)
            .map((a) => `${a.stamp.p}.${a.stamp.c}`)
            .toSorted();
          if (!interleaved || lastAppendLine) {
            expect(ackStamps.toSorted()).toEqual(traceStamps);
          }
          expect(new Set(ackStamps).size).toBe(ackStamps.length);
          compareFacts(state, !interleaved ? "exact" : lastAppendLine ? "final" : "mid");
          continue;
        }
        // acquire / replace / publish / enter: inside one door call.
        expect(doorFacts(where, idToOcc)).toEqual(lastFacts as unknown as DoorFacts);
      }

      // The trace's final facts hold at the door.
      compareFacts(trace[trace.length - 1]!, interleaved ? "final" : "exact");
      if (file === "unheldBatch-witness.itf.json") {
        const before = doorFacts(where, idToOcc);
        expect(() =>
          appendRecords(handleOf(1), [
            {
              partition: "private",
              stream: "events",
              kind: "note-set",
              agent: "tester",
              body: { text: "x" },
            },
          ]),
        ).toThrow();
        expect(doorFacts(where, idToOcc)).toEqual(before);
      }
      for (const runtime of writers.values()) {
        runtime.handle?.close();
        runtime.resources.close();
      }
    });
  }
});
