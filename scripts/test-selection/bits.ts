/**
 * Fixed-width bit sets over the test population, and the propagation of
 * root sets along a directed graph through its strongly connected
 * components.
 */

export class Bits {
  readonly words: Uint32Array;

  constructor(
    readonly size: number,
    words?: Uint32Array,
  ) {
    this.words = words ?? new Uint32Array(Math.ceil(size / 32));
  }

  static of(size: number, indexes: Iterable<number>): Bits {
    const bits = new Bits(size);
    for (const index of indexes) bits.set(index);
    return bits;
  }

  set(index: number): void {
    this.words[index >>> 5]! |= 1 << (index & 31);
  }

  has(index: number): boolean {
    return (this.words[index >>> 5]! & (1 << (index & 31))) !== 0;
  }

  or(other: Bits | null): this {
    if (other === null) return this;
    for (let i = 0; i < this.words.length; i += 1) this.words[i]! |= other.words[i]!;
    return this;
  }

  and(other: Bits): Bits {
    const out = new Bits(this.size);
    for (let i = 0; i < this.words.length; i += 1) out.words[i] = this.words[i]! & other.words[i]!;
    return out;
  }

  clone(): Bits {
    return new Bits(this.size, this.words.slice());
  }

  count(): number {
    let total = 0;
    for (let word of this.words) {
      while (word !== 0) {
        word &= word - 1;
        total += 1;
      }
    }
    return total;
  }

  isEmpty(): boolean {
    return this.words.every((word) => word === 0);
  }

  indexes(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.size; i += 1) if (this.has(i)) out.push(i);
    return out;
  }
}

/**
 * For every node, the set of roots that reach it: `roots[r]` is the node
 * index of root `r`. Iterative Tarjan, then one pass over the components
 * from sources to sinks.
 */
export function propagate(
  succ: ReadonlyArray<ReadonlyArray<number>>,
  roots: ReadonlyArray<number>,
): (Bits | null)[] {
  const n = succ.length;
  const width = roots.length;
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const comp = new Int32Array(n).fill(-1);
  const stack: number[] = [];
  const order: number[][] = [];
  let counter = 0;
  const work: Array<{ node: number; edge: number }> = [];
  for (let start = 0; start < n; start += 1) {
    if (index[start] !== -1) continue;
    work.push({ node: start, edge: 0 });
    index[start] = low[start] = counter++;
    stack.push(start);
    onStack[start] = 1;
    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const edges = succ[frame.node]!;
      if (frame.edge < edges.length) {
        const next = edges[frame.edge++]!;
        if (index[next] === -1) {
          index[next] = low[next] = counter++;
          stack.push(next);
          onStack[next] = 1;
          work.push({ node: next, edge: 0 });
        } else if (onStack[next] === 1) {
          low[frame.node] = Math.min(low[frame.node]!, index[next]!);
        }
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1]!.node;
        low[parent] = Math.min(low[parent]!, low[frame.node]!);
      }
      if (low[frame.node] === index[frame.node]) {
        const members: number[] = [];
        let member: number;
        do {
          member = stack.pop()!;
          onStack[member] = 0;
          comp[member] = order.length;
          members.push(member);
        } while (member !== frame.node);
        order.push(members);
      }
    }
  }
  const compBits: (Bits | null)[] = new Array(order.length).fill(null);
  for (const [r, node] of roots.entries()) {
    const c = comp[node]!;
    compBits[c] ??= new Bits(width);
    compBits[c]!.set(r);
  }
  for (let c = order.length - 1; c >= 0; c -= 1) {
    const bits = compBits[c];
    if (bits === null || bits === undefined) continue;
    for (const member of order[c]!) {
      for (const next of succ[member]!) {
        const target = comp[next]!;
        if (target === c) continue;
        compBits[target] ??= new Bits(width);
        compBits[target]!.or(bits);
      }
    }
  }
  const out: (Bits | null)[] = new Array(n);
  for (let node = 0; node < n; node += 1) out[node] = compBits[comp[node]!] ?? null;
  return out;
}
