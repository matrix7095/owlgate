import { join, resolve } from "node:path";
import { build, type BuildOptions, buildSync } from "esbuild";
import { resolveOverlay } from "../../../tools/overlay.js";
import {
  assertDesignSystemInvariants,
  assertValidOrcaTree,
  PLUGIN_DECLARATIVE_COMPONENT_NAMES,
  type OrcaValidationOptions,
} from "./orca-layout-validator.js";

export interface VNode {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
  readonly key?: string;
}

export interface PanelCheckScenario {
  readonly storage?: Record<string, unknown>;
  readonly requests?: Record<string, unknown>;
}

export type RequestHandler = (payload?: unknown) => unknown;

export interface MountPanelOptions {
  readonly requests?: Record<string, unknown>;
  readonly locale?: string;
  readonly colorScheme?: "dark" | "light";
  readonly client?: string;
  readonly initialStorage?: Record<string, unknown>;
  readonly initialPluginStorage?: Record<string, unknown>;
  readonly validate?: boolean;
  readonly validateDesignSystem?: boolean;
  readonly validationOptions?: OrcaValidationOptions;
}

export interface Disposable {
  dispose(): void;
}

export interface MountedPanel {
  readonly Panel: () => unknown;
  readonly setup: (ctx?: { readonly subscriptions: Disposable[]; readonly visible?: unknown }) => void;
  readonly render: (context?: string, opts?: { readonly validate?: boolean; readonly validateDesignSystem?: boolean }) => unknown;
  readonly flush: (ticks?: number) => Promise<void>;
  readonly press: (node: VNode) => void;
  readonly change: (node: VNode, value: unknown) => void;
  readonly dispose: () => void;
  readonly storage: Map<string, unknown>;
  readonly pluginStore: Map<string, unknown>;
  readonly requestsSent: ReadonlyArray<{ readonly method: string; readonly payload: unknown }>;
  readonly filesSaved: ReadonlyArray<Record<string, unknown>>;
  readonly openedUrls: readonly string[];
  readonly emitEvent: (name: string, payload: unknown) => void;
}

const FRAGMENT_SYMBOL = Symbol.for("orca.declarative.fragment");

let cachedPanelFactory: ((
  req: (id: string) => unknown,
  m: { exports: Record<string, unknown> },
  e: Record<string, unknown>,
) => void) | null = null;
let cachedCheckBuilder: ((nowMs?: number) => Record<string, PanelCheckScenario>) | null = null;

const SOURCE = resolve(process.env["OWLGATE_TEST_TREE"] === "next" ? "next" : "src");
/** The panel of a source tree, or else of the tree under test. Only the asynchronous build of esbuild takes plugins. */
export async function buildPanel(options: BuildOptions, source = SOURCE): Promise<string> {
  const { outputFiles } = await build({
    ...options,
    entryPoints: [join(source, "apps/plugin/panel.tsx")],
    bundle: true,
    write: false,
    format: "cjs",
    plugins: source === resolve("next") ? [{ name: "next", setup: (b) => b.onResolve({ filter: /^\./ }, ({ path, importer }) => { const file = resolveOverlay(path, importer); return file ? { path: file } : null; }) }] : [],
  });
  return outputFiles![0]!.text;
}
let panelCode = "";
/** From now on `mountPanel` draws the panel of this source tree. */
export async function usePanelOf(source: string): Promise<void> {
  panelCode = await buildPanel({ platform: "node", jsx: "automatic", external: ["orca", "react/jsx-runtime"] }, source);
  cachedPanelFactory = null;
}
await usePanelOf(SOURCE);
export const getPanelCode = (): string => panelCode;

function getPanelFactory(): (
  req: (id: string) => unknown,
  m: { exports: Record<string, unknown> },
  e: Record<string, unknown>,
) => void {
  if (cachedPanelFactory !== null) return cachedPanelFactory;
  cachedPanelFactory = new Function("require", "module", "exports", getPanelCode()) as (
    req: (id: string) => unknown,
    m: { exports: Record<string, unknown> },
    e: Record<string, unknown>,
  ) => void;
  return cachedPanelFactory;
}

export function loadPanelCheckScenarios(options?: { readonly nowMs?: number }): Record<string, PanelCheckScenario> {
  if (cachedCheckBuilder === null) {
    const out = buildSync({
      entryPoints: [join(process.cwd(), "src/apps/plugin/panel.check.ts")],
      bundle: true,
      write: false,
      format: "cjs",
      platform: "node",
      external: ["orca/testing"],
    });
    const code = out.outputFiles[0]!.text;
    const mod = { exports: {} as Record<string, unknown> };
    const fn = new Function("require", "module", "exports", code) as (
      req: (id: string) => unknown,
      m: { exports: Record<string, unknown> },
      e: Record<string, unknown>,
    ) => void;
    fn(
      (id: string) => {
        if (id === "orca/testing") {
          return { defineCheck: <T,>(scenarios: T): T => scenarios };
        }
        throw new Error(`Unexpected require in panel.check.ts: ${id}`);
      },
      mod,
      mod.exports,
    );
    const builder = mod.exports["buildPanelCheckScenarios"];
    if (typeof builder === "function") {
      cachedCheckBuilder = builder as (nowMs?: number) => Record<string, PanelCheckScenario>;
    } else {
      const exported = (mod.exports["default"] ?? mod.exports) as Record<string, PanelCheckScenario>;
      cachedCheckBuilder = () => exported;
    }
  }
  return cachedCheckBuilder(options?.nowMs ?? Date.now());
}

export async function flushMicrotasks(ticks = 12): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

export function collectText(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).filter(Boolean).join(" ");
  if (typeof node === "object" && "type" in (node as Record<string, unknown>)) {
    const vn = node as VNode;
    if (vn.type === FRAGMENT_SYMBOL) {
      return collectText(vn.props?.["children"]);
    }
    if (typeof vn.type === "function") {
      return collectText((vn.type as (p: Record<string, unknown>) => unknown)(vn.props ?? {}));
    }
    const parts: string[] = [];
    for (const k of ["title", "label", "description", "code"]) {
      const val = vn.props?.[k];
      if (typeof val === "string" && val) parts.push(val);
    }
    const ch = collectText(vn.props?.["children"]);
    if (ch) parts.push(ch);
    return parts.join(" ");
  }
  return "";
}

export function findNodes(
  node: unknown,
  pred: (n: VNode) => boolean,
  out: VNode[] = [],
): VNode[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, pred, out);
    return out;
  }
  if ("type" in (node as Record<string, unknown>)) {
    const vn = node as VNode;
    if (vn.type === FRAGMENT_SYMBOL) {
      findNodes(vn.props?.["children"], pred, out);
      return out;
    }
    if (typeof vn.type === "function") {
      findNodes((vn.type as (p: Record<string, unknown>) => unknown)(vn.props ?? {}), pred, out);
      return out;
    }
    if (pred(vn)) out.push(vn);
    if (vn.props?.["children"] !== undefined) findNodes(vn.props["children"], pred, out);
  }
  return out;
}

interface InternalAtom<T = unknown> {
  value: T;
  readonly key?: string;
  readonly persist?: string;
  readonly compute?: () => T;
}

export function mountPanel(opts: MountPanelOptions = {}): MountedPanel {
  const storage = new Map<string, unknown>(Object.entries(opts.initialStorage ?? {}));
  const pluginStore = new Map<string, unknown>(Object.entries(opts.initialPluginStorage ?? {}));
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const requestsSent: Array<{ readonly method: string; readonly payload: unknown }> = [];
  const filesSaved: Array<Record<string, unknown>> = [];
  const openedUrls: string[] = [];
  const defaultSubs: Disposable[] = [];
  const requestMap = opts.requests ?? {};
  const defaultValidate = opts.validate ?? true;
  const defaultValidateDesign = opts.validateDesignSystem ?? defaultValidate;

  const componentExports: Record<string, string> = {};
  for (const name of PLUGIN_DECLARATIVE_COMPONENT_NAMES) {
    componentExports[name] = name;
  }

  const fakeOrca: Record<string, unknown> = {
    ...componentExports,
    Fragment: FRAGMENT_SYMBOL,
    atom: <T,>(...args: unknown[]): InternalAtom<T> => {
      if (args.length <= 1) {
        return { value: args[0] as T };
      }
      const key = String(args[0]);
      const init = args[1];
      const atomOpts = args[2] as { readonly persist?: string } | undefined;
      const persist = atomOpts?.persist;
      let val: unknown = init;
      if (persist === "plugin" && pluginStore.has(key)) {
        val = structuredClone(pluginStore.get(key));
      } else if (persist !== "plugin" && storage.has(key)) {
        val = structuredClone(storage.get(key));
      }
      return {
        value: val as T,
        key,
        ...(persist !== undefined ? { persist } : {}),
      };
    },
    derived: <T,>(compute: () => T): InternalAtom<T> => ({ value: compute(), compute }),
    read: <T,>(a: InternalAtom<T>): T => (a.compute ? a.compute() : a.value),
    set: <T,>(a: InternalAtom<T>, v: T): void => {
      a.value = v;
      if (a.key) {
        if (a.persist === "plugin") pluginStore.set(a.key, structuredClone(v));
        else if (a.persist === "storage") storage.set(a.key, structuredClone(v));
      }
    },
    update: <T,>(a: InternalAtom<T>, fn: (prev: T) => T): void => {
      const next = fn(a.value);
      a.value = next;
      if (a.key) {
        if (a.persist === "plugin") pluginStore.set(a.key, structuredClone(next));
        else if (a.persist === "storage") storage.set(a.key, structuredClone(next));
      }
    },
    env: {
      locale: opts.locale ?? "zh-CN",
      theme: { colorScheme: opts.colorScheme ?? "dark" },
      client: opts.client ?? "desktop",
    },
    plugin: {
      request: async (method: string, payload?: unknown) => {
        requestsSent.push({ method, payload });
        const handler = requestMap[method];
        if (typeof handler === "function") {
          return (handler as RequestHandler)(payload);
        }
        return handler !== undefined ? structuredClone(handler) : null;
      },
      on: (event: string, fn: (payload: unknown) => void): Disposable => {
        let bucket = listeners.get(event);
        if (!bucket) {
          bucket = new Set();
          listeners.set(event, bucket);
        }
        bucket.add(fn);
        return {
          dispose: () => {
            bucket?.delete(fn);
          },
        };
      },
    },
    files: {
      saveAs: async (saveOpts: Record<string, unknown>) => {
        filesSaved.push(saveOpts);
        return { saved: true, path: `/tmp/${String(saveOpts["suggestedName"] ?? "export.txt")}` };
      },
    },
    shell: {
      openExternal: async (url: string) => {
        openedUrls.push(url);
        return { ok: true };
      },
    },
    storage: {
      get: async (key: string) => storage.get(key) ?? null,
      set: async (key: string, value: unknown) => {
        storage.set(key, structuredClone(value));
      },
      delete: async (key: string) => {
        storage.delete(key);
      },
    },
    host: {
      has: () => false,
      call: async () => null,
    },
    ui: {
      render: () => {},
      notify: () => {},
    },
    api: { major: 1, minor: 10 },
  };

  const makeElement = (type: unknown, props: Record<string, unknown> | null | undefined, key?: unknown): VNode => {
    const rawProps = props ?? {};
    const effectiveKey = key !== undefined && key !== null
      ? String(key)
      : (rawProps["key"] !== undefined && rawProps["key"] !== null ? String(rawProps["key"]) : undefined);
    const cleanProps = "key" in rawProps
      ? Object.fromEntries(Object.entries(rawProps).filter(([k]) => k !== "key"))
      : rawProps;
    return effectiveKey !== undefined
      ? { type, props: cleanProps, key: effectiveKey }
      : { type, props: cleanProps };
  };

  const jsxRuntime = {
    jsx: makeElement,
    jsxs: makeElement,
    Fragment: FRAGMENT_SYMBOL,
  };

  const mod = { exports: {} as Record<string, unknown> };
  getPanelFactory()(
    (id: string) => {
      if (id === "orca") return fakeOrca;
      if (id === "react/jsx-runtime") return jsxRuntime;
      throw new Error(`Unexpected require in panel.tsx: ${id}`);
    },
    mod,
    mod.exports,
  );

  const Panel = mod.exports["default"] as () => unknown;
  const rawSetup = mod.exports["setup"] as (ctx: { readonly subscriptions: Disposable[]; readonly visible?: unknown }) => void;

  const setup = (ctx?: { readonly subscriptions: Disposable[]; readonly visible?: unknown }): void => {
    rawSetup(ctx ?? { subscriptions: defaultSubs });
  };

  const render = (context?: string, renderOpts?: { readonly validate?: boolean; readonly validateDesignSystem?: boolean }): unknown => {
    const tree = Panel();
    const shouldValidate = renderOpts?.validate ?? defaultValidate;
    if (shouldValidate) {
      assertValidOrcaTree(tree, context, opts.validationOptions);
    }
    const shouldValidateDesign = renderOpts?.validateDesignSystem ?? defaultValidateDesign;
    if (shouldValidateDesign) {
      const storedLocale = storage.get("panel.locale");
      const activeLocale = storedLocale === "en" || storedLocale === "zh-CN"
        ? storedLocale
        : (opts.locale === "en" ? "en" : "zh-CN");
      assertDesignSystemInvariants(tree, context, { locale: activeLocale });
    }
    return tree;
  };

  const press = (node: VNode): void => {
    const handler = node.props["onPress"];
    if (typeof handler !== "function") {
      throw new Error(`Expected node <${String(node.type)}> to have an onPress handler`);
    }
    (handler as () => void)();
  };

  const change = (node: VNode, value: unknown): void => {
    const handler = node.props["onChange"];
    if (typeof handler !== "function") {
      throw new Error(`Expected node <${String(node.type)}> to have an onChange handler`);
    }
    (handler as (v: unknown) => void)(value);
  };

  const dispose = (): void => {
    while (defaultSubs.length > 0) {
      defaultSubs.pop()?.dispose();
    }
    listeners.clear();
  };

  const emitEvent = (name: string, payload: unknown): void => {
    for (const cb of listeners.get(name) ?? []) {
      cb(payload);
    }
  };

  return {
    Panel,
    setup,
    render,
    flush: flushMicrotasks,
    press,
    change,
    dispose,
    storage,
    pluginStore,
    requestsSent,
    filesSaved,
    openedUrls,
    emitEvent,
  };
}

type HostOption = { readonly value: string; readonly label: string; readonly disabled?: boolean };
/** The header host `Select`. */
export function hostSelect(panel: unknown): VNode {
  const node = findNodes(panel, (n) => n.type === "Select" && /^(?:主机|Host)$/.test(String(n.props["label"])))[0];
  if (!node) throw new Error("host select not found");
  return node;
}
export const hostOptions = (panel: unknown): HostOption[] => hostSelect(panel).props["options"] as HostOption[];
/** The label the closed host `Select` shows. */
export const shownHost = (panel: unknown): string => {
  const sel = hostSelect(panel);
  return hostOptions(panel).find((o) => o.value === sel.props["value"])!.label;
};

/** Picks the header host option whose label starts with `name`; "follow" picks the follow option. */
export function pickHostRow(h: MountedPanel, name: string | "follow"): void {
  const option = hostOptions(h.Panel()).find((o) => (name === "follow" ? o.value === "@follow" : o.value !== "@follow" && o.label.startsWith(name)));
  if (!option) throw new Error(`host option "${name}" not found`);
  h.change(hostSelect(h.Panel()), option.value);
}
