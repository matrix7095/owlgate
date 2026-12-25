declare module "orca/worker" {
  export interface OrcaApiVersion { readonly major: number; readonly minor: number; }
  export interface OrcaWorkspaceContext {
    readonly workspaceId?: string; readonly branch: string; readonly displayName: string;
    readonly terminals: readonly { readonly id: string; readonly title?: string }[];
  }
  export interface OrcaWorkspaceChangedEvent { readonly context: OrcaWorkspaceContext | null; }
  export interface OrcaWorkspaceCreatedEvent {
    readonly workspaceId?: string; readonly workspaceListId?: string; readonly path?: string;
    readonly branch?: string | null; readonly name?: string; readonly project?: string | null;
    readonly projectId?: string | null; readonly hostId?: string | null; readonly kind?: "worktree" | "folder";
  }
  export interface OrcaWorkspaceRemovedEvent {
    readonly workspaceId?: string; readonly workspaceListId?: string; readonly path?: string; readonly hostId?: string | null;
  }
  export interface OrcaAgentStatusChangedEvent {
    readonly workspaceId?: string; readonly workspaceListId?: string;
    readonly state?: "working" | "blocked" | "waiting" | "done" | string;
    readonly sessionId?: string | null; readonly terminalId?: string | null; readonly agent?: string | null;
  }
  export interface OrcaStatusBarUpdateParams {
    readonly id: string; readonly text?: string; readonly icon?: string;
    readonly tone?: "neutral" | "accent" | "success" | "warning" | "danger"; readonly tooltip?: string; readonly visible?: boolean;
  }
  export interface OrcaToolBeforeEvent {
    readonly agent?: string; readonly workspaceId?: string | null; readonly terminalId?: string;
    readonly tool?: string; readonly toolName?: string; readonly command?: string;
    readonly input?: Record<string, unknown>; readonly callId?: string;
  }
  export interface OrcaDisposable { dispose(): void; }
  export interface OrcaWorkerApi {
    readonly api?: OrcaApiVersion;
    log(message: string): void;
    host: { call(method: string, params?: Record<string, unknown>): Promise<unknown>; has?(method: string): boolean };
    panels: { handle<Req = unknown, Res = unknown>(method: string, handler: (payload: Req) => Promise<Res> | Res): void; post(event: string, payload: unknown): void };
    hooks: { on(event: "agent.tool.before", handler: (ev: OrcaToolBeforeEvent) => { readonly deny: string } | undefined | Promise<{ readonly deny: string } | undefined>): void };
    events?: {
      on(event: "workspace.created", handler: (payload: OrcaWorkspaceCreatedEvent) => void | Promise<void>): OrcaDisposable | void;
      on(event: "workspace.removed", handler: (payload: OrcaWorkspaceRemovedEvent) => void | Promise<void>): OrcaDisposable | void;
      on(event: "agent.status.changed", handler: (payload: OrcaAgentStatusChangedEvent) => void | Promise<void>): OrcaDisposable | void;
      on(event: "workspace.changed", handler: (payload: OrcaWorkspaceChangedEvent) => void | Promise<void>): OrcaDisposable | void;
      on(event: string, handler: (payload: unknown) => void | Promise<void>): OrcaDisposable | void;
    };
    storage: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; keys?(): Promise<readonly string[]>; delete?(key: string): Promise<void> };
    settings?: { get(key: string): Promise<unknown> };
  }
}

declare module "orca" {
  export type OrcaElement = { readonly $$typeof: symbol };
  export type OrcaTextNode = string | number | boolean | null | undefined | readonly OrcaTextNode[];
  export type OrcaNode = OrcaElement | string | number | boolean | null | undefined | readonly OrcaNode[];
  export type OrcaComponent<P> = (props: P) => OrcaNode;
  export type ReadonlyAtom<T> = { readonly __orcaAtom: T };
  export type Atom<T> = ReadonlyAtom<T> & { readonly __orcaWritable: true };
  export type Disposable = { dispose(): void };
  export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

  export const Fragment: unique symbol;
  export function h(type: unknown, props: object | null, ...children: OrcaNode[]): OrcaElement;

  export type AtomOptions<T> = { readonly persist?: "memory" | "plugin" | "workspace" | "storage"; readonly version?: number; readonly migrate?: (stored: JsonValue, fromVersion: number) => T };
  export function atom<T>(initial: T): Atom<T>;
  export function atom<T>(key: string, initial: T, options?: AtomOptions<T>): Atom<T>;
  export function read<T>(atom: ReadonlyAtom<T>): T;
  export function set<T>(atom: Atom<T>, value: T): void;

  export type PanelContext = { readonly subscriptions: Disposable[]; readonly signal: AbortSignal; readonly visible: ReadonlyAtom<boolean>; readonly panel: { readonly id: string } };
  export const env: { readonly locale: string; readonly theme: { readonly colorScheme: "light" | "dark" }; readonly client: "desktop" };
  export const files: { saveAs(options: { suggestedName?: string; mimeType?: string; data: string | ArrayBuffer }): Promise<{ status: "saved" | "cancelled" }> };
  export const plugin: {
    request<Res = unknown>(name: string, input?: unknown, options?: { readonly signal?: AbortSignal; readonly timeoutMs?: number }): Promise<Res>;
    on(event: string, handler: (payload: unknown) => void): Disposable;
  };

  export type Gap = "none" | "xs" | "sm" | "md" | "lg";
  export type Align = "start" | "center" | "end" | "stretch";
  export type Justify = "start" | "center" | "end" | "between";
  export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
  export type Size = "xs" | "sm" | "md";
  export type Variant = "solid" | "outline" | "ghost";
  export type MaxHeight = "sm" | "md" | "lg" | "none";
  export type IconName =
    | "activity" | "bar-chart-3" | "bell" | "blocks" | "book" | "bot" | "bug" | "calendar" | "cloud" | "code"
    | "database" | "file-text" | "flag" | "folder" | "gauge" | "globe" | "hammer" | "layers" | "lightbulb"
    | "package" | "plug" | "puzzle" | "rocket" | "star" | "terminal" | "wrench" | "zap" | "add" | "remove"
    | "delete" | "edit" | "refresh" | "search" | "settings" | "check" | "close" | "info" | "warning" | "error"
    | "open-external" | "copy" | "download" | "upload" | "play" | "pause" | "stop" | "more" | "expand"
    | "collapse" | "next" | "filter" | "branch" | "file" | "agent" | "link";

  type WithChildren = { readonly children?: OrcaNode };
  type WithText = { readonly children?: OrcaTextNode };
  type Leaf = { readonly children?: never };
  type Press = () => unknown;
  type BoxLength = number | `${number}%`;

  export const Stack: OrcaComponent<WithChildren & { readonly gap?: Gap; readonly align?: Align }>;
  export const Row: OrcaComponent<WithChildren & { readonly gap?: Gap; readonly align?: Align; readonly justify?: Justify; readonly wrap?: boolean }>;
  export const Text: OrcaComponent<WithChildren & { readonly tone?: Tone; readonly muted?: boolean; readonly size?: Size; readonly weight?: "regular" | "medium" | "semibold"; readonly truncate?: boolean }>;
  export const Heading: OrcaComponent<WithChildren & { readonly level?: 1 | 2 | 3 }>;
  export const Button: OrcaComponent<WithText & { readonly variant?: Variant; readonly tone?: Tone; readonly size?: Size; readonly icon?: IconName; readonly tooltip?: string; readonly disabled?: boolean; readonly onPress?: Press }>;
  export const IconButton: OrcaComponent<Leaf & { readonly icon: IconName; readonly label: string; readonly tooltip?: string; readonly variant?: Variant; readonly tone?: Tone; readonly size?: Size; readonly disabled?: boolean; readonly onPress?: Press }>;
  export const Badge: OrcaComponent<WithText & { readonly tone?: Tone }>;
  export const List: OrcaComponent<WithChildren & { readonly label?: string }>;
  export const ListItem: OrcaComponent<WithChildren & { readonly title?: string; readonly description?: string; readonly icon?: IconName; readonly current?: boolean; readonly disabled?: boolean; readonly onPress?: Press }>;
  export const Input: OrcaComponent<Leaf & { readonly label: string; readonly labelHidden?: boolean; readonly value?: string; readonly defaultValue?: string; readonly placeholder?: string; readonly type?: "text" | "search" | "password"; readonly maxLength?: number; readonly invalid?: boolean; readonly disabled?: boolean; readonly onChange?: (value: string) => void; readonly onSubmit?: (value: string) => void }>;
  export const Switch: OrcaComponent<Leaf & { readonly label: string; readonly checked?: boolean; readonly defaultChecked?: boolean; readonly disabled?: boolean; readonly onChange?: (checked: boolean) => void }>;
  export const Select: OrcaComponent<Leaf & { readonly label: string; readonly labelHidden?: boolean; readonly value?: string; readonly defaultValue?: string; readonly placeholder?: string; readonly options: readonly { readonly value: string; readonly label: string; readonly disabled?: boolean }[]; readonly disabled?: boolean; readonly onChange?: (value: string) => void }>;
  export const Separator: OrcaComponent<Leaf & { readonly orientation?: "horizontal" | "vertical" }>;
  export const Spinner: OrcaComponent<Leaf & { readonly label: string; readonly labelHidden?: boolean }>;
  export const Code: OrcaComponent<WithText & { readonly block?: boolean }>;
  export const Field: OrcaComponent<WithChildren & { readonly label: string; readonly description?: string; readonly error?: string; readonly required?: boolean }>;
  /** Holds only `Tab`. Orca draws the children of the chosen one. */
  export const Tabs: OrcaComponent<WithChildren & { readonly label: string; readonly value?: string; readonly defaultValue?: string; readonly onChange?: (value: string) => void }>;
  export const Tab: OrcaComponent<WithChildren & { readonly value: string; readonly label: string; readonly icon?: IconName; readonly disabled?: boolean }>;
  export const Collapsible: OrcaComponent<WithChildren & { readonly title: string; readonly description?: string; readonly open?: boolean; readonly defaultOpen?: boolean; readonly disabled?: boolean; readonly onChange?: (open: boolean) => void }>;
  export const Callout: OrcaComponent<WithChildren & { readonly tone?: Tone; readonly title?: string; readonly icon?: IconName }>;
  export const Skeleton: OrcaComponent<Leaf & { readonly shape?: "text" | "block" | "circle"; readonly lines?: number; readonly label?: string }>;
  export const Box: OrcaComponent<WithChildren & {
    readonly direction?: "row" | "column"; readonly gap?: Gap; readonly padding?: Gap; readonly paddingX?: Gap; readonly paddingY?: Gap; readonly margin?: Gap;
    readonly align?: Align; readonly justify?: Justify; readonly wrap?: boolean; readonly grow?: boolean; readonly shrink?: boolean;
    readonly width?: BoxLength; readonly height?: BoxLength; readonly minWidth?: BoxLength; readonly minHeight?: BoxLength; readonly maxWidth?: BoxLength; readonly maxHeight?: BoxLength;
    readonly columns?: 1 | 2 | 3 | 4 | 5 | 6; readonly scroll?: "x" | "y" | "both"; readonly border?: boolean | Tone;
    readonly radius?: "none" | "sm" | "md" | "lg" | "full"; readonly background?: "none" | "muted" | "card" | Tone;
  }>;
  export const RelativeTime: OrcaComponent<Leaf & { readonly at: number; readonly format?: "long" | "short" | "duration"; readonly tone?: Tone; readonly muted?: boolean }>;
  export const CodeView: OrcaComponent<Leaf & { readonly code: string; readonly language?: string; readonly label?: string; readonly lineNumbers?: boolean; readonly wrap?: boolean; readonly maxHeight?: MaxHeight }>;
  export const Image: OrcaComponent<Leaf & { readonly src: string; readonly alt: string; readonly size?: "xs" | "sm" | "md" | "lg" | "full"; readonly fit?: "contain" | "cover"; readonly rounded?: boolean }>;
}

declare module "orca/jsx-runtime" {
  import type { OrcaElement, OrcaNode } from "orca";
  export { Fragment } from "orca";
  export function jsx(type: unknown, props: object, key?: string | number): OrcaElement;
  export function jsxs(type: unknown, props: object, key?: string | number): OrcaElement;
  export namespace JSX {
    type Element = OrcaElement;
    type ElementType = (props: never) => OrcaNode;
    type ElementChildrenAttribute = { children: unknown };
    type IntrinsicAttributes = { key?: string | number };
    type IntrinsicElements = {};
  }
}

declare module "orca/jsx-dev-runtime" {
  import type { OrcaElement } from "orca";
  export { Fragment, JSX } from "orca/jsx-runtime";
  export function jsxDEV(type: unknown, props: object, key?: string | number): OrcaElement;
}

declare module "orca/testing" {
  export function defineCheck<S extends Record<string, { readonly storage?: Record<string, unknown>; readonly requests?: Record<string, unknown> }>>(scenarios: S): S;
}

declare namespace JSX {
  type Element = import("orca").OrcaElement;
  type ElementType = (props: never) => import("orca").OrcaNode;
  type ElementChildrenAttribute = { children: unknown };
  type IntrinsicAttributes = { key?: string | number };
  type IntrinsicElements = {};
}
