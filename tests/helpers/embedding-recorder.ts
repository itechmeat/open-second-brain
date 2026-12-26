/**
 * Doubles of an embedding endpoint that keep every text they are given, so
 * that a test states what left the process and not what a predicate said.
 */

import { spyOn, type Mock } from "bun:test";

/** A vector over a few words, so that texts sharing them are near each other. */
function vectorOf(text: string): number[] {
  const count = (word: string): number => text.toLowerCase().split(word).length - 1;
  return [1, count("lantern"), count("harbour"), count("orchard")];
}

/** The network as a hosted provider answers it, with vectors of four numbers. */
export function recordEmbeddingRequests(beforeAnswer: () => void = () => {}): {
  /** Every text a request carried, in order. */
  readonly sent: string[];
  readonly fetchDouble: Mock<typeof fetch>;
} {
  const sent: string[] = [];
  const fetchDouble = spyOn(globalThis, "fetch").mockImplementation((async (
    _url: unknown,
    init?: RequestInit,
  ) => {
    const { input } = JSON.parse(String(init?.body)) as { input: string | string[] };
    const texts = Array.isArray(input) ? input : [input];
    sent.push(...texts);
    beforeAnswer();
    const rows = texts.map((text, index) => ({ index, embedding: vectorOf(text) }));
    return Response.json({ data: rows, results: rows });
  }) as unknown as typeof fetch);
  return { sent, fetchDouble };
}

/** A provider that says of itself where its texts go; every text gets the same vector. */
export function recordingEmbedder(textStaysOnMachine: boolean) {
  const sent: string[] = [];
  return {
    sent,
    name: "recording",
    model: "recording",
    dimension: 2,
    textStaysOnMachine,
    embed: (texts: ReadonlyArray<string>): Promise<number[][]> => {
      sent.push(...texts);
      return Promise.resolve(texts.map(() => [1, 0]));
    },
    ping: () => Promise.resolve({ ok: true as const, dimension: 2 }),
  };
}
