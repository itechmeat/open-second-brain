/**
 * A minimal in-process stand-in for the browser, enough to run the pulse
 * page shell's script (`src/core/pulse/web/shell.html`) without a real
 * browser: a sealed fake `document` whose elements accept only the DOM
 * calls the script is allowed to make, and fakes of `fetch`,
 * `EventSource`, `Notification`, the clipboard and storage that record
 * what the script asked for. The script's timers run only when the test
 * runs them, and `fetch` answers with the board or with a failure, as the
 * test sets it, or holds the answer until the test gives it or the page
 * aborts the request; a save that succeeds writes its order to the board
 * the fake serves. As in a browser, an element taken out of the page loses
 * the keyboard focus, and a focus that moves fires `focusout`.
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
  "aria-describedby",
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

/** The document of the shell run last, whose `activeElement` a `focus()` call moves. */
let focusedIn: FakeDocument | null = null;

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
  /** The open state of a `details` element. */
  open = false;
  value = "";
  /** The box a test gives the element, for the page's own hit tests. */
  rect = { left: 0, top: 0, width: 0, height: 0 };
  scrollLeft = 0;
  scrollWidth = 0;
  clientWidth = 0;
  readonly captured: unknown[] = [];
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
      if (child instanceof FakeElement) child.blurWithin();
    }
    child.parent = this;
    this.childList.push(child);
    return child;
  }

  replaceChildren(...children: Array<FakeElement | FakeText>): void {
    for (const c of this.childList.splice(0)) {
      c.parent = null;
      if (c instanceof FakeElement) c.blurWithin();
    }
    for (const c of children) this.appendChild(c);
  }

  remove(): void {
    if (this.parent === null) return;
    const siblings = this.parent.childList;
    siblings.splice(siblings.indexOf(this), 1);
    this.parent = null;
    this.blurWithin();
  }

  /*
   * As in a browser: a focused element taken out of the document loses the
   * focus, also when it is put back at once, and `focusout` fires on it with
   * no related target.
   */
  private blurWithin(): void {
    const doc = focusedIn;
    const active = doc?.activeElement;
    if (!doc || !active) return;
    for (let node: FakeElement | null = active; node !== null; node = node.parent) {
      if (node === this) {
        doc.activeElement = null;
        bubble(active, "focusout", { target: active, relatedTarget: null });
        return;
      }
    }
  }

  /** The parent element, as the DOM names it. */
  get parentNode(): FakeElement | null {
    return this.parent;
  }

  /** Whether the element is in the document: under its body. */
  get isConnected(): boolean {
    let top: FakeElement | null = this.parent;
    if (top === null) return this.tagName === "body";
    while (top.parent !== null) top = top.parent;
    return top.tagName === "body";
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

  /** As in a browser: the element that had the focus gets `focusout` naming this one; a detached element takes no focus. */
  focus(_options?: unknown): void {
    const doc = focusedIn;
    if (doc === null || !this.isConnected) return;
    const before = doc.activeElement;
    if (before === this) return;
    if (before !== null) {
      doc.activeElement = null;
      bubble(before, "focusout", { target: before, relatedTarget: this });
      // A listener that moved the focus elsewhere wins, as in a browser.
      if (doc.activeElement !== null) return;
    }
    doc.activeElement = this;
  }

  select(): void {}

  getBoundingClientRect(): {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } {
    const r = this.rect;
    return { ...r, right: r.left + r.width, bottom: r.top + r.height };
  }

  setPointerCapture(id: unknown): void {
    this.captured.push(id);
  }

  releasePointerCapture(): void {}

  scrollBy(options: { left?: number }): void {
    this.scrollLeft += Number(options?.left ?? 0);
  }

  /** A copy of the element with its attributes (and its children when `deep`), as the markup's templates are cloned. */
  cloneNode(deep?: boolean): FakeElement {
    const copy = new FakeElement(this.tagName);
    for (const [name, value] of this.attributes) copy.attributes.set(name, value);
    if (deep === true) {
      for (const c of this.childList) {
        copy.appendChild(c instanceof FakeText ? new FakeText(c.data) : c.cloneNode(true));
      }
    }
    return copy;
  }
}

/** Fire `type` on `el` and then on each of its ancestors, as a bubbling event does. */
export function bubble(el: FakeElement, type: string, event: Record<string, unknown>): void {
  for (let node: FakeElement | null = el; node !== null; node = node.parent) {
    for (const l of node.listeners.get(type) ?? []) l(event);
  }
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
  /** The element `focus()` was last called on, null once it leaves the document. */
  activeElement: FakeElement | null = null;

  /** The elements of the shell's own markup that carry an id, with their tags. */
  constructor(shellHtml: string) {
    for (const m of shellHtml.matchAll(/<([a-z0-9]+)\b[^>]*\sid="([^"]+)"[^>]*>/g)) {
      const el = new FakeElement(m[1] ?? "div");
      for (const a of m[0].matchAll(/\s([a-z-]+)="([^"]*)"/g)) el.attributes.set(a[1]!, a[2]!);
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
  /** Every POST the page sent, with its address, headers and body. */
  readonly posts: Array<{ url: string; headers: Record<string, string>; body: string }>;
  /** The status a POST is answered with. */
  postStatus: number;
  /** While true, a POST waits until the test answers it with `answerPost`. */
  holdPosts: boolean;
  /**
   * Answer the oldest POST still waiting with `status`. A `2xx` answer
   * writes the posted order to the board the service serves, as the
   * service does, unless `keepBoard`: the board the test set meanwhile
   * was written after that post (another tab saved later).
   */
  answerPost(status: number, options?: { readonly keepBoard?: boolean }): void;
  /** While true, a fetch of the board waits until the test answers it with `answerBoard`, or the page aborts it. */
  holdBoards: boolean;
  /** Answer the oldest fetch of the board still waiting, with the board. */
  answerBoard(): void;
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

/** As a browser's fetch: a request whose signal is aborted fails with an AbortError. */
function abortable<T>(signal: AbortSignal | undefined, answer: Promise<T>): Promise<T> {
  if (signal === undefined) return answer;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    answer.then(resolve, reject);
  });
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
  focusedIn = document;
  const sources: FakeEventSource[] = [];
  const requests: string[] = [];
  const clipboard: string[] = [];
  const notifications: ShownNotification[] = [];
  const storage = new Map<string, string>();
  const hasNotifications = !("permission" in options) || options.permission !== undefined;
  let permission = options.permission ?? "default";
  // Timers run only when the test says so: the script's own clock.
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const held: Array<(status: number, keepBoard: boolean) => void> = [];
  const heldBoards: Array<() => void> = [];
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
    posts: [] as Array<{ url: string; headers: Record<string, string>; body: string }>,
    postStatus: 204,
    holdPosts: false,
    answerPost: (status: number, how?: { readonly keepBoard?: boolean }): void => {
      const next = held.shift();
      if (next === undefined) throw new Error("no POST waits for an answer");
      next(status, how?.keepBoard === true);
    },
    holdBoards: false,
    answerBoard: (): void => {
      const next = heldBoards.shift();
      if (next === undefined) throw new Error("no fetch of the board waits for an answer");
      next();
    },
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
  /* The service's write: the posted ids first, in their order, then every other group as it was. */
  const writeOrder = (body: string): void => {
    const board = browser.board as { groups?: Array<{ id?: unknown }> } | null;
    if (board === null || typeof board !== "object" || !Array.isArray(board.groups)) return;
    const order = (JSON.parse(body) as { order: string[] }).order;
    const groups = board.groups;
    const named = order
      .map((id) => groups.find((g) => g.id === id))
      .filter((g): g is { id?: unknown } => g !== undefined);
    browser.board = { ...board, groups: [...named, ...groups.filter((g) => !named.includes(g))] };
  };
  const fetchFake = (
    url: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
    },
  ) => {
    if (init?.method === "POST") {
      const body = String(init.body);
      browser.posts.push({ url: String(url), headers: { ...init.headers }, body });
      const answer = (status: number) => ({ ok: status >= 200 && status < 300, status });
      if (browser.holdPosts) {
        return abortable(
          init.signal,
          new Promise((resolve) =>
            held.push((s, keepBoard) => {
              if (s >= 200 && s < 300 && !keepBoard) writeOrder(body);
              resolve(answer(s));
            }),
          ),
        );
      }
      if (browser.postStatus >= 200 && browser.postStatus < 300) writeOrder(body);
      return Promise.resolve(answer(browser.postStatus));
    }
    requests.push(String(url));
    if (browser.fetchAnswer === "fail") {
      return Promise.resolve({
        ok: false,
        status: 503,
        json: () => Promise.resolve({ error: "the board is not available" }),
      });
    }
    const served = () => {
      const board = JSON.parse(JSON.stringify(browser.board)) as unknown;
      return { ok: true, status: 200, json: () => Promise.resolve(board) };
    };
    if (browser.holdBoards) {
      return abortable(
        init?.signal,
        new Promise((resolve) => heldBoards.push(() => resolve(served()))),
      );
    }
    return Promise.resolve(served());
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
