/**
 * The runtime graph of the checkout and what each test can reach.
 *
 * Two graphs share one pass over the parsed files: the file graph (every
 * runtime import, literal dynamic import, resolved literal load and proven
 * launch of a repository entry) gives each test's explicit closure; the
 * owner graph (module initialization and the declarations code references)
 * gives each test's reach, which discharges an indirect operation only
 * when no reachable code can run it.
 */

import { Bits, propagate } from "./bits.ts";
import { type FileFacts, INIT, MAIN, NAMESPACE, type OpenLoad } from "./facts.ts";
import { resolveTarget, type ResolveContext, type Target } from "./resolve.ts";
import { classifyLaunch, type LaunchClass, prefixesOf, resolveValue, substitute } from "./sites.ts";
import { knownPrefix, type Value } from "./values.ts";

export interface SiteRef {
  readonly file: string;
  readonly owner: string;
}

export interface BroadSite extends SiteRef {
  readonly testCapable: boolean;
  readonly detail: string;
}

export interface ObservationSite extends SiteRef {
  /** The known path prefix the site can read below; `""` is the whole repository. */
  readonly prefix: string;
  readonly form: string;
}

export interface OpenSite extends SiteRef {
  readonly detail: string;
}

export interface EngineInput extends ResolveContext {
  readonly facts: ReadonlyMap<string, FileFacts>;
  /** Root paths whose reach is computed: the tests first, then any other entry asked about. */
  readonly roots: ReadonlyArray<string>;
}

const MAX_DEPTH = 4;
/** A file the module loader runs as code. */
const CODE_FILE = /\.(?:[cm]?js|[cm]?tsx?)$/;

export class Engine {
  private readonly nodeIds = new Map<string, number>();
  private readonly succ: number[][] = [];
  private readonly fileIds = new Map<string, number>();
  private readonly fileSucc: number[][] = [];
  private readonly exportMemo = new Map<string, number[]>();
  readonly targets = new Map<string, Map<string, Target>>();
  /** Files with a static import that resolves to nothing or to code this pass cannot read. */
  readonly openFiles = new Map<string, string>();
  readonly openSites: OpenSite[] = [];
  readonly broadSites: BroadSite[] = [];
  readonly observations: ObservationSite[] = [];
  readonly entryEdges: Array<SiteRef & { entry: string }> = [];
  private reach: (Bits | null)[] = [];
  private closure: (Bits | null)[] = [];
  readonly width: number;

  constructor(readonly input: EngineInput) {
    this.width = input.roots.length;
    this.build();
  }

  private node(file: string, owner: string): number {
    const key = `${file}\u0000${owner}`;
    let id = this.nodeIds.get(key);
    if (id === undefined) {
      id = this.succ.length;
      this.nodeIds.set(key, id);
      this.succ.push([]);
    }
    return id;
  }

  private fileNode(path: string): number {
    let id = this.fileIds.get(path);
    if (id === undefined) {
      id = this.fileSucc.length;
      this.fileIds.set(path, id);
      this.fileSucc.push([]);
    }
    return id;
  }

  target(from: string, spec: string): Target {
    let perFile = this.targets.get(from);
    if (perFile === undefined) {
      perFile = new Map();
      this.targets.set(from, perFile);
    }
    let found = perFile.get(spec);
    if (found === undefined) {
      found = resolveTarget(from, spec, this.input);
      perFile.set(spec, found);
    }
    return found;
  }

  exportedValue(file: string, name: string): Value | undefined {
    return this.input.facts.get(file)?.exportedValues.get(name);
  }

  exportedFunction(file: string, name: string, depth = 0): { file: string; name: string } | null {
    const facts = this.input.facts.get(file);
    if (facts === undefined || depth > 6) return null;
    const exp = facts.exports.get(name);
    if (exp === undefined) {
      for (const star of facts.stars) {
        const to = this.parsedTarget(file, star);
        const found = to === null ? null : this.exportedFunction(to, name, depth + 1);
        if (found !== null) return found;
      }
      return null;
    }
    if ("spec" in exp) {
      const to = this.parsedTarget(file, exp.spec);
      return to === null ? null : this.exportedFunction(to, exp.name, depth + 1);
    }
    const imported = facts.imports.get(exp.local);
    if (imported !== undefined) {
      const to = this.parsedTarget(file, imported.spec);
      return to === null ? null : this.exportedFunction(to, imported.name, depth + 1);
    }
    return { file, name: exp.local };
  }

  returnValue(file: string, name: string): Value | undefined {
    return this.input.facts.get(file)?.returnValues.get(name);
  }

  /** The parsed file a specifier of `from` resolves to, or `null`. */
  parsedTarget(from: string, spec: string): string | null {
    const target = this.target(from, spec);
    return target.kind === "file" && this.input.facts.has(target.path) ? target.path : null;
  }

  /** The owner nodes an export name of `file` stands for. */
  exportTarget(file: string, name: string, seen = new Set<string>()): number[] {
    const key = `${file}\u0000${name}`;
    const memo = this.exportMemo.get(key);
    if (memo !== undefined) return memo;
    if (seen.has(key)) return [];
    seen.add(key);
    const facts = this.input.facts.get(file);
    let out: number[] = [];
    if (facts === undefined) {
      out = [];
    } else if (name === NAMESPACE) {
      out = [this.node(file, NAMESPACE)];
    } else {
      const exp = facts.exports.get(name);
      if (exp !== undefined && "local" in exp) {
        out = this.localTarget(facts, exp.local, seen);
      } else if (exp !== undefined) {
        const to = this.parsedTarget(file, exp.spec);
        out = to === null ? [] : this.exportTarget(to, exp.name, seen);
      } else {
        for (const star of facts.stars) {
          const to = this.parsedTarget(file, star);
          if (to !== null) out.push(...this.exportTarget(to, name, seen));
        }
        if (out.length === 0 && name !== "default") out = [this.node(file, NAMESPACE)];
      }
    }
    this.exportMemo.set(key, out);
    return out;
  }

  private localTarget(facts: FileFacts, local: string, seen: Set<string>): number[] {
    const imported = facts.imports.get(local);
    if (imported !== undefined) {
      const to = this.parsedTarget(facts.path, imported.spec);
      return to === null ? [] : this.exportTarget(to, imported.name, seen);
    }
    return facts.decls.includes(local)
      ? [this.node(facts.path, local)]
      : [this.node(facts.path, INIT)];
  }

  /** The owner nodes a top-level name of `facts` refers to. */
  private nameTargets(facts: FileFacts, name: string): number[] {
    return this.localTarget(facts, name, new Set());
  }

  private build(): void {
    const { facts } = this.input;
    for (const root of this.input.roots) {
      // A root is started, so its guarded main code runs with it.
      this.succ[this.node(root, INIT)]!.push(this.node(root, MAIN));
      this.fileNode(root);
    }
    for (const [path, file] of facts) {
      const init = this.node(path, INIT);
      const fileId = this.fileNode(path);
      const ns = this.node(path, NAMESPACE);
      this.succ[ns]!.push(init);
      for (const decl of file.decls) {
        const id = this.node(path, decl);
        this.succ[id]!.push(init);
      }
      for (const name of file.exports.keys()) this.succ[ns]!.push(...this.exportTarget(path, name));
      for (const star of file.stars) {
        const to = this.parsedTarget(path, star);
        if (to !== null) this.succ[ns]!.push(this.node(to, NAMESPACE));
      }
      for (const edge of file.edges) {
        const target = this.target(path, edge.spec);
        const from = this.node(path, edge.owner);
        if (target.kind === "file") {
          this.fileSucc[fileId]!.push(this.fileNode(target.path));
          if (facts.has(target.path)) {
            this.succ[from]!.push(this.node(target.path, INIT));
            if (edge.when === "dynamic") this.succ[from]!.push(this.node(target.path, NAMESPACE));
          } else if (/\.(?:[cm]?js|tsx?)$/.test(target.path)) {
            this.unreadable(
              path,
              edge.owner,
              edge.when,
              `${edge.form} of ${target.path}, which this pass cannot read`,
            );
          }
        } else if (target.kind === "unresolved") {
          this.unreadable(
            path,
            edge.owner,
            edge.when,
            `${edge.form} ${edge.spec}: ${target.reason}`,
          );
        }
      }
      for (const load of file.openLoads) this.recordLoad(path, load);
      for (const [owner, names] of file.refs) {
        const from = this.node(path, owner);
        for (const name of names) this.succ[from]!.push(...this.nameTargets(file, name));
      }
      for (const [owner, members] of file.members) {
        const from = this.node(path, owner);
        for (const member of members) {
          const [local, name] = member.split("\u0000") as [string, string];
          const imported = file.imports.get(local);
          const to = imported === undefined ? null : this.parsedTarget(path, imported.spec);
          if (to !== null) this.succ[from]!.push(...this.exportTarget(to, name));
        }
      }
    }
    this.expandSites();
    for (const edge of this.entryEdges) {
      const from = this.node(edge.file, edge.owner);
      this.succ[from]!.push(this.node(edge.entry, INIT), this.node(edge.entry, NAMESPACE));
      this.succ[from]!.push(this.node(edge.entry, MAIN));
      this.fileSucc[this.fileNode(edge.file)]!.push(this.fileNode(edge.entry));
    }
    const rootNodes = this.input.roots.map((root) => this.node(root, INIT));
    this.reach = propagate(this.succ, rootNodes);
    this.closure = propagate(
      this.fileSucc,
      this.input.roots.map((root) => this.fileNode(root)),
    );
  }

  /**
   * A load of a computed name. One whose name is proven to lie below a
   * directory of the repository, or to be one of its files, loads any file
   * there; every other one can load anything.
   */
  private recordLoad(file: string, load: OpenLoad): void {
    const names = this.loadable(file, resolveValue(this, file, load.target));
    if (names === null) {
      this.openSites.push({ file, owner: load.owner, detail: `${load.form} ${load.detail}` });
      return;
    }
    const from = this.node(file, load.owner);
    for (const name of names) {
      this.fileSucc[this.fileNode(file)]!.push(this.fileNode(name));
      if (this.input.facts.has(name))
        this.succ[from]!.push(this.node(name, INIT), this.node(name, NAMESPACE));
    }
  }

  /** The tracked files a load of `value` can name, or `null` when nothing bounds them. */
  private loadable(file: string, value: Value): string[] | null {
    if (value.t === "alt") {
      const each = value.vs.map((one) => this.loadable(file, one));
      return each.includes(null) ? null : [...new Set(each.flatMap((names) => names ?? []))];
    }
    if (value.t === "str") {
      const target = this.target(file, value.v);
      if (target.kind === "unresolved") return null;
      return target.kind !== "file" ? [] : this.readableCode([target.path]);
    }
    if (value.t !== "repo") return null;
    const prefix = knownPrefix(value);
    if (prefix === "") return null;
    return this.readableCode(
      [...this.input.files].filter((path) => path === prefix || path.startsWith(`${prefix}/`)),
    );
  }

  /** `paths`, or `null` when there is none or one is code this pass did not parse. */
  private readableCode(paths: string[]): string[] | null {
    const unread = paths.some(
      (path) => CODE_FILE.test(path) && !path.endsWith(".d.ts") && !this.input.facts.has(path),
    );
    return paths.length === 0 || unread ? null : paths;
  }

  private unreadable(
    file: string,
    owner: string,
    when: "static" | "dynamic",
    detail: string,
  ): void {
    if (when === "static") {
      if (!this.openFiles.has(file)) this.openFiles.set(file, detail);
    } else {
      this.openSites.push({ file, owner, detail });
    }
  }

  /** Callers of each top-level function, and the owners where it escapes. */
  private callIndex(): {
    callers: Map<number, Array<SiteRef & { args: ReadonlyArray<Value> }>>;
    escaped: Map<number, SiteRef[]>;
  } {
    const callers = new Map<number, Array<SiteRef & { args: ReadonlyArray<Value> }>>();
    const escaped = new Map<number, SiteRef[]>();
    const push = <T>(map: Map<number, T[]>, key: number, value: T): void => {
      const list = map.get(key) ?? [];
      list.push(value);
      map.set(key, list);
    };
    for (const [path, file] of this.input.facts) {
      for (const call of file.calls) {
        let targets: number[];
        if (call.callee.includes("\u0000")) {
          const [local, member] = call.callee.split("\u0000") as [string, string];
          const imported = file.imports.get(local);
          const to = imported === undefined ? null : this.parsedTarget(path, imported.spec);
          targets = to === null ? [] : this.exportTarget(to, member);
        } else {
          targets = this.nameTargets(file, call.callee);
        }
        for (const target of targets)
          push(callers, target, { file: path, owner: call.owner, args: call.args });
      }
      for (const [name, owners] of file.escapes) {
        const targets = this.nameTargets(file, name);
        const binding = file.imports.get(name);
        if (binding?.name === NAMESPACE) {
          const to = this.parsedTarget(path, binding.spec);
          if (to !== null) {
            for (const exported of this.input.facts.get(to)?.exports.keys() ?? [])
              targets.push(...this.exportTarget(to, exported));
          }
        }
        for (const target of targets)
          for (const owner of owners) push(escaped, target, { file: path, owner });
      }
    }
    return { callers, escaped };
  }

  /** Every launch and observation with imports resolved and parameters bound at each call site. */
  private expandSites(): void {
    const { callers, escaped } = this.callIndex();
    const expand = (
      file: string,
      owner: string,
      value: Value,
      depth: number,
      emit: (file: string, owner: string, value: Value) => void,
    ): void => {
      const resolved = resolveValue(this, file, value);
      const fn = paramFunction(resolved);
      if (fn === null) {
        emit(file, owner, resolved);
        return;
      }
      const id = this.nodeIds.get(`${file}\u0000${fn}`);
      if (depth >= MAX_DEPTH || id === undefined) {
        emit(file, owner, substitute(resolved, fn, null));
        return;
      }
      for (const caller of callers.get(id) ?? []) {
        expand(
          caller.file,
          caller.owner,
          substitute(resolved, fn, caller.args, (v) => resolveValue(this, caller.file, v)),
          depth + 1,
          emit,
        );
      }
      for (const escape of escaped.get(id) ?? [])
        emit(escape.file, escape.owner, substitute(resolved, fn, null));
    };
    for (const [path, file] of this.input.facts) {
      for (const launch of file.launches) {
        const pack: Value = {
          t: "arr",
          items: [launch.command, launch.cwd ?? { t: "str", v: "<cwd>" }],
          rest: null,
        };
        expand(path, launch.owner, pack, 0, (site, owner, value) => {
          const [command, cwd] =
            value.t === "arr" ? [value.items[0]!, value.items[1]!] : [value, value];
          const cls = classifyLaunch(
            launch.form,
            command,
            cwd.t === "str" && cwd.v === "<cwd>" ? null : cwd,
            launch.detail,
          );
          this.recordLaunch(site, owner, cls);
        });
      }
      for (const observation of file.observations) {
        expand(path, observation.owner, observation.target, 0, (site, owner, value) => {
          for (const prefix of prefixesOf(value))
            this.observations.push({ file: site, owner, prefix, form: observation.form });
        });
      }
    }
  }

  private recordLaunch(file: string, owner: string, cls: LaunchClass): void {
    for (const prefix of cls.observes)
      this.observations.push({ file, owner, prefix, form: "launch" });
    for (const entry of cls.entries) {
      if (this.input.facts.has(entry)) this.entryEdges.push({ file, owner, entry });
      else
        this.broadSites.push({
          file,
          owner,
          testCapable: true,
          detail: `launch of ${entry}, which this pass cannot read`,
        });
    }
    if (cls.broad !== null)
      this.broadSites.push({
        file,
        owner,
        testCapable: cls.broad.testCapable,
        detail: cls.broad.detail,
      });
  }

  /** The roots whose reach includes the owner `owner` of `file`. */
  reachOf(file: string, owner: string): Bits | null {
    const id = this.nodeIds.get(`${file}\u0000${owner}`);
    return id === undefined ? null : (this.reach[id] ?? null);
  }

  /** The roots whose explicit closure contains `path`. */
  closureOf(path: string): Bits | null {
    const id = this.fileIds.get(path);
    return id === undefined ? null : (this.closure[id] ?? null);
  }

  empty(): Bits {
    return new Bits(this.width);
  }

  /** The union of the reach of a list of sites. */
  reachUnion(sites: Iterable<SiteRef>): Bits {
    const out = this.empty();
    for (const site of sites) out.or(this.reachOf(site.file, site.owner));
    return out;
  }
}

/** The top-level function whose parameter a value depends on, or `null`. */
function paramFunction(value: Value): string | null {
  switch (value.t) {
    case "param":
      return value.fn;
    case "op":
      for (const part of value.parts) {
        const fn = paramFunction(part);
        if (fn !== null) return fn;
      }
      return null;
    case "call":
      for (const arg of value.args) {
        const fn = paramFunction(arg);
        if (fn !== null) return fn;
      }
      return null;
    case "arr":
      for (const item of value.items) {
        const fn = paramFunction(item);
        if (fn !== null) return fn;
      }
      return value.rest === null ? null : paramFunction(value.rest);
    case "alt":
      for (const one of value.vs) {
        const fn = paramFunction(one);
        if (fn !== null) return fn;
      }
      return null;
    default:
      return null;
  }
}
