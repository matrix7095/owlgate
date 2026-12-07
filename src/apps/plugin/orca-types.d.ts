declare module "orca/worker" {
  export interface OrcaWorkspaceInfo {
    readonly id: string;
    readonly kind?: "worktree" | "folder";
    readonly name?: string;
    readonly project?: string | null;
    readonly projectId?: string | null;
    readonly hostId: string | null;
    readonly path: string;
    readonly branch?: string | null;
  }

  export interface OrcaProjectInfo {
    readonly id: string;
    readonly name: string;
    readonly kind?: "git" | "folder";
    readonly hostId: string | null;
    readonly path: string;
    readonly hidden?: boolean;
  }

  export interface OrcaWorkspaceContext {
    readonly workspaceId?: string;
    readonly branch: string;
    readonly displayName: string;
    readonly terminals: readonly { readonly id: string; readonly title?: string }[];
  }

  export interface OrcaWorkspaceChangedEvent {
    readonly context: OrcaWorkspaceContext | null;
  }

  export interface OrcaToolBeforeEvent {
    readonly agent?: string;
    readonly workspaceId?: string | null;
    readonly terminalId?: string;
    readonly tool?: string;
    readonly toolName?: string;
    readonly command?: string;
    readonly input?: Record<string, unknown>;
    readonly callId?: string;
  }

  export interface OrcaDisposable {
    dispose(): void;
  }

  export interface OrcaWorkerApi {
    log(message: string): void;
    host: {
      call(method: string, params?: Record<string, unknown>): Promise<unknown>;
      has?(method: string): boolean;
    };
    panels: {
      handle<Req = unknown, Res = unknown>(
        method: string,
        handler: (payload: Req) => Promise<Res> | Res,
      ): void;
      post(event: string, payload: unknown): void;
    };
    hooks: {
      on(
        event: "agent.tool.before",
        handler: (
          ev: OrcaToolBeforeEvent,
        ) => { readonly deny: string } | undefined | Promise<{ readonly deny: string } | undefined>,
      ): void;
    };
    events?: {
      on(event: string, handler: (payload: unknown) => void | Promise<void>): OrcaDisposable | void;
    };
    storage: {
      get(key: string): Promise<unknown>;
      set(key: string, value: unknown): Promise<void>;
    };
    settings?: {
      get(key: string): Promise<unknown>;
    };
  }
}

declare module "orca" {
  export interface Disposable {
    dispose(): void;
  }
  export interface ReadonlyAtom<T> {
    readonly __atom: T;
  }
  export interface Atom<T> extends ReadonlyAtom<T> {}
  export interface PanelContext {
    readonly visible: ReadonlyAtom<boolean>;
    readonly subscriptions: Disposable[];
    readonly signal?: AbortSignal;
    readonly panel?: { readonly id: string };
  }
  export function atom<T>(initial: T): Atom<T>;
  export function atom<T>(key: string, initial: T, opts?: { persist?: "memory" | "plugin" | "workspace" | "storage" }): Atom<T>;
  export function read<T>(a: ReadonlyAtom<T>): T;
  export function set<T>(a: Atom<T>, value: T): void;
  export function update<T>(a: Atom<T>, fn: (prev: T) => T): void;
  export const env: {
    readonly locale: string;
    readonly theme: { readonly colorScheme: "light" | "dark" };
    readonly client: "desktop";
  };
  export const plugin: {
    request<Res = unknown>(method: string, payload?: unknown, opts?: { readonly timeoutMs?: number }): Promise<Res>;
    on(event: string, cb: (payload: unknown) => void): Disposable;
  };
  export function Stack(props: Record<string, unknown>): unknown;
  export function Row(props: Record<string, unknown>): unknown;
  export function Box(props: Record<string, unknown>): unknown;
  export function Grid(props: Record<string, unknown>): unknown;
  export function Heading(props: Record<string, unknown>): unknown;
  export function Text(props: Record<string, unknown>): unknown;
  export function Code(props: Record<string, unknown>): unknown;
  export function Badge(props: Record<string, unknown>): unknown;
  export function Button(props: Record<string, unknown>): unknown;
  export function IconButton(props: Record<string, unknown>): unknown;
  export function Image(props: Record<string, unknown>): unknown;
  export function Input(props: Record<string, unknown>): unknown;
  export function Switch(props: Record<string, unknown>): unknown;
  export function Select(props: Record<string, unknown>): unknown;
  export function Slider(props: Record<string, unknown>): unknown;
  export function Tabs(props: Record<string, unknown>): unknown;
  export function Tab(props: Record<string, unknown>): unknown;
  export function Card(props: Record<string, unknown>): unknown;
  export function Callout(props: Record<string, unknown>): unknown;
  export function CodeView(props: Record<string, unknown>): unknown;
  export function Collapsible(props: Record<string, unknown>): unknown;
  export function KeyValue(props: Record<string, unknown>): unknown;
  export function List(props: Record<string, unknown>): unknown;
  export function ListItem(props: Record<string, unknown>): unknown;
  export function EmptyState(props: Record<string, unknown>): unknown;
  export function Spinner(props: Record<string, unknown>): unknown;
  export function Separator(props: Record<string, unknown>): unknown;
  export const files: {
    saveAs(options: {
      readonly suggestedName?: string;
      readonly mimeType?: string;
      readonly data: string | ArrayBuffer;
    }): Promise<{ readonly status: "saved" | "cancelled" }>;
  };
}

declare module "orca/testing" {
  export function defineCheck<S extends Record<string, { readonly requests?: Record<string, unknown> }>>(scenarios: S): S;
}
