/**
 * A minimal in-process stand-in for the browser, enough to run the pulse
 * page shell's script (`src/core/pulse/web/shell.html`) without a real
 * browser: a sealed fake `document` whose elements accept only the DOM
 * calls the script is allowed to make, and fakes of `fetch`,
 * `EventSource`, `Notification`, the clipboard and storage that record
 * what the script asked for. The script's timers run only when the test
 * runs them, and `fetch` answers with the board or with a failure, as the
 * test sets it.
 *
 * Every fake object is sealed and the script runs in strict mode, so an
 * assignment the fakes do not define (`innerHTML`, `src`, `href`, `style`,
 * `onclick`, `className`, ...) throws instead of passing unseen.
 */
import { compileFunction } from "node:vm";

/** Element names the page may create. */
export const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  "a",
  "aside",
  "b",
  "button",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "h2",
  "h3",
  "header",
  "li",
  "ol",
  "p",
  "section",
  "span",
  "summary",
  "textarea",
  "time",
  "ul",
]);

/**
 * Attributes the page may set: none of them loads or runs anything. `href`
 * and `id` carry only a group's position (`#g1`, `g1`); the tests hold them
 * to that shape.
 */
export const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  "aria-busy",
  "aria-hidden",
  "aria-label",
  "aria-pressed",
  "class",
  "datetime",
  "dir",
  "href",
  "id",
  "readonly",
  "title",
  "type",
]);

export class FakeText {
  readonly nodeType = 3;
  parent: FakeElement | null = null;
  constructor(public data: string) {
    Object.seal(this);
  }
}

type Listener = (event: Record<string, unknown>) => void;

export class FakeElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly childList: Array<FakeElement | FakeText> = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener[]>();
  readonly scrolled: unknown[] = [];
  parent: FakeElement | null = null;
  hidden = false;
  disabled = false;
  value = "";
  readonly classList: {
    add(name: string): void;
    remove(name: string): void;
    contains(name: string): boolean;
  };

  constructor(tag: string) {
    this.tagName = tag.toLowerCase();
    const names = (): string[] => (this.attributes.get("class") ?? "").split(/\s+/).filter(Boolean);
    const write = (list: string[]) => this.attributes.set("class", list.join(" "));
    this.classList = Object.freeze({
      add: (name: string) => write([...new Set([...names(), name])]),
      remove: (name: string) => write(names().filter((n) => n !== name)),
      contains: (name: string) => names().includes(name),
    });
    Object.seal(this);
  }

  get textContent(): string {
    return this.childList.map((c) => (c instanceof FakeText ? c.data : c.textContent)).join("");
  }

  set textContent(value: unknown) {
    this.replaceChildren();
    const text = value === null || value === undefined ? "" : String(value);
    if (text !== "") this.appendChild(new FakeText(text));
  }

  set innerHTML(_value: unknown) {
    throw new Error("innerHTML is not allowed");
  }

  set outerHTML(_value: unknown) {
    throw new Error("outerHTML is not allowed");
  }

  insertAdjacentHTML(): never {
    throw new Error("insertAdjacentHTML is not allowed");
  }

  appendChild<T extends FakeElement | FakeText>(child: T): T {
    if (!(child instanceof FakeElement) && !(child instanceof FakeText)) {
      throw new Error("only fake nodes can be appended");
    }
    if (child.parent !== null) {
      const siblings = child.parent.childList;
      siblings.splice(siblings.indexOf(child), 1);
    }
    child.parent = this;
    this.childList.push(child);
    return child;
  }

  replaceChildren(...children: Array<FakeElement | FakeText>): void {
    for (const c of this.childList.splice(0)) c.parent = null;
    for (const c of children) this.appendChild(c);
  }

  remove(): void {
    if (this.parent === null) return;
    const siblings = this.parent.childList;
    siblings.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }

  setAttribute(name: string, value: unknown): void {
    this.attributes.set(String(name).toLowerCase(), String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  scrollIntoView(options?: unknown): void {
    this.scrolled.push(options);
  }

  focus(): void {}

  select(): void {}
}

/** Every element below `root`, depth first, `root` included. */
export function elementsOf(root: FakeElement): FakeElement[] {
  const out: FakeElement[] = [root];
  for (const c of root.childList) if (c instanceof FakeElement) out.push(...elementsOf(c));
  return out;
}

/** Every text node below `root`, with the element that holds it. */
export function textsOf(root: FakeElement): Array<{ text: string; parent: FakeElement }> {
  const out: Array<{ text: string; parent: FakeElement }> = [];
  for (const c of root.childList) {
    if (c instanceof FakeText) out.push({ text: c.data, parent: root });
    else out.push(...textsOf(c));
  }
  return out;
}

/** The nearest `dir` attribute of an element or its ancestors. */
export function dirOf(el: FakeElement | null): string | null {
  for (let e = el; e !== null; e = e.parent) {
    const dir = e.attributes.get("dir");
    if (dir !== undefined) return dir;
  }
  return null;
}

/** Fire the listeners of `type` on an element or a fake target. */
export function fire(
  target: { listeners: Map<string, Listener[]> },
  type: string,
  event: Record<string, unknown> = {},
): void {
  for (const l of target.listeners.get(type) ?? []) l(event);
}

export class FakeDocument {
  readonly created: FakeElement[] = [];
  readonly requestedIds = new Set<string>();
  readonly listeners = new Map<string, Listener[]>();
  readonly byId = new Map<string, FakeElement>();
  readonly body = new FakeElement("body");
  visibilityState = "visible";
  copyCommands = 0;

  /** The elements of the shell's own markup that carry an id, with their tags. */
  constructor(shellHtml: string) {
    for (const m of shellHtml.matchAll(/<([a-z0-9]+)\b[^>]*\sid="([^"]+)"[^>]*>/g)) {
      const el = new FakeElement(m[1] ?? "div");
      el.attributes.set("id", m[2] ?? "");
      if (/\shidden[\s>]/.test(m[0])) el.hidden = true;
      this.body.appendChild(el);
      this.byId.set(m[2] ?? "", el);
    }
    Object.seal(this);
  }

  createElement(tag: string): FakeElement {
    const el = new FakeElement(tag);
    this.created.push(el);
    return el;
  }

  createTextNode(text: unknown): FakeText {
    return new FakeText(String(text));
  }

  getElementById(id: string): FakeElement | null {
    this.requestedIds.add(id);
    return this.byId.get(id) ?? null;
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  execCommand(): boolean {
    this.copyCommands += 1;
    return false;
  }

  write(): never {
    throw new Error("document.write is not allowed");
  }
}

/** A recorded `EventSource`. */
export class FakeEventSource {
  readonly url: string;
  readyState = 0;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  emit(revision: number): void {
    this.onmessage?.({ data: JSON.stringify({ revision }) });
  }

  fail(closed = false): void {
    this.readyState = closed ? 2 : 0;
    this.onerror?.({});
  }
}

/** A recorded `Notification`. */
export interface ShownNotification {
  readonly title: string;
  readonly options: { body?: string; tag?: string };
  onclick: (() => void) | null;
  closed: boolean;
}

export interface Browser {
  readonly document: FakeDocument;
  readonly window: {
    readonly listeners: Map<string, Listener[]>;
    focused: number;
  };
  readonly requests: string[];
  readonly sources: FakeEventSource[];
  readonly clipboard: string[];
  readonly notifications: ShownNotification[];
  readonly storage: Map<string, string>;
  permissionAsked: number;
  /** The board `fetch` answers with. */
  board: unknown;
  /** How `fetch` answers: with the board, or with a failure status. */
  fetchAnswer: "board" | "fail";
  /** The waits of the timers the script set and has not cleared, in the order set. */
  timers(): number[];
  /** Run every timer pending now, in the order set. */
  runTimers(): void;
  /** The script's own functions. */
  readonly api: {
    readonly notificationsFor: (previous: unknown, next: unknown) => unknown[];
  };
  /** Let every pending promise settle. */
  flush(): Promise<void>;
}

export interface BrowserOptions {
  readonly board: unknown;
  readonly secure?: boolean;
  /** `undefined` takes the Notification API away. */
  readonly permission?: "default" | "granted" | "denied" | undefined;
  /** What a permission request resolves to. */
  readonly grant?: "granted" | "denied";
  readonly storageThrows?: boolean;
  readonly pathname?: string;
}

/** The text of the shell's one script element. */
export function scriptOf(shellHtml: string): string {
  const m = /<script>([\s\S]*?)<\/script>/.exec(shellHtml);
  if (m?.[1] === undefined) throw new Error("the shell has no script");
  return m[1];
}

/** Run the shell's script against the fakes. */
export function runShell(shellHtml: string, options: BrowserOptions): Browser {
  const document = new FakeDocument(shellHtml);
  const sources: FakeEventSource[] = [];
  const requests: string[] = [];
  const clipboard: string[] = [];
  const notifications: ShownNotification[] = [];
  const storage = new Map<string, string>();
  const hasNotifications = !("permission" in options) || options.permission !== undefined;
  let permission = options.permission ?? "default";
  // Timers run only when the test says so: the script's own clock.
  const pending = new Map<number, { fn: () => void; ms: number }>();
  let nextTimer = 0;

  const browser = {
    document,
    window: Object.seal({ listeners: new Map<string, Listener[]>(), focused: 0 }),
    requests,
    sources,
    clipboard,
    notifications,
    storage,
    permissionAsked: 0,
    board: options.board,
    fetchAnswer: "board" as "board" | "fail",
    timers: () => [...pending.values()].map((t) => t.ms),
    runTimers: () => {
      const due = [...pending.entries()];
      for (const [id, timer] of due) {
        if (!pending.delete(id)) continue;
        timer.fn();
      }
    },
    api: { notificationsFor: (_p: unknown, _n: unknown): unknown[] => [] },
    flush: async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      await Bun.sleep(1);
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    },
  };

  const storageApi = Object.freeze({
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
  });
  const window = Object.seal({
    isSecureContext: options.secure ?? true,
    get localStorage() {
      if (options.storageThrows === true) throw new Error("storage is blocked");
      return storageApi;
    },
    addEventListener: (type: string, listener: Listener) => {
      const list = browser.window.listeners.get(type) ?? [];
      list.push(listener);
      browser.window.listeners.set(type, list);
    },
    focus: () => {
      browser.window.focused += 1;
    },
  });
  const navigator = Object.freeze({
    clipboard: Object.freeze({
      writeText: (text: string) => {
        clipboard.push(text);
        return Promise.resolve();
      },
    }),
  });
  const location = Object.freeze({ pathname: options.pathname ?? "/" });
  const fetchFake = (url: string) => {
    requests.push(String(url));
    if (browser.fetchAnswer === "fail") {
      return Promise.resolve({
        ok: false,
        status: 503,
        json: () => Promise.resolve({ error: "the board is not available" }),
      });
    }
    const board = JSON.parse(JSON.stringify(browser.board)) as unknown;
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(board) });
  };
  class EventSourceFake extends FakeEventSource {
    constructor(url: string) {
      super(url);
      sources.push(this);
      Object.seal(this);
    }
  }
  class NotificationFake {
    static get permission() {
      return permission;
    }
    static requestPermission(callback?: (r: string) => void): Promise<string> {
      browser.permissionAsked += 1;
      permission = options.grant ?? "granted";
      callback?.(permission);
      return Promise.resolve(permission);
    }
    constructor(title: string, opts: { body?: string; tag?: string }) {
      const shown: ShownNotification = {
        title,
        options: { ...opts },
        onclick: null,
        closed: false,
      };
      notifications.push(shown);
      const self = {
        set onclick(fn: () => void) {
          shown.onclick = fn;
        },
        close() {
          shown.closed = true;
        },
      };
      return Object.seal(self) as unknown as NotificationFake;
    }
  }
  const timers = {
    set: (fn: () => void, ms: number) => {
      nextTimer += 1;
      pending.set(nextTimer, { fn, ms: Number(ms) });
      return nextTimer;
    },
    clear: (id: number) => void pending.delete(id),
  };

  const names = [
    "window",
    "document",
    "navigator",
    "location",
    "fetch",
    "EventSource",
    "Notification",
    "setTimeout",
    "clearTimeout",
  ];
  // The page's own script, compiled as the body of a function of this
  // realm whose parameters stand in for the browser's globals.
  const run = compileFunction(
    `${scriptOf(shellHtml)}\n;return { notificationsFor: notificationsFor };`,
    names,
  ) as (...args: unknown[]) => Browser["api"];
  const api = run(
    window,
    document,
    navigator,
    location,
    fetchFake,
    EventSourceFake,
    hasNotifications ? NotificationFake : undefined,
    timers.set,
    timers.clear,
  );
  return Object.assign(browser, { api });
}
