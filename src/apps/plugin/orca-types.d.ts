declare module "orca/worker" {
  export interface OrcaApiVersion {
    readonly major: number;
    readonly minor: number;
  }

  export interface OrcaWorkspaceStatus {
    readonly state?: string;
    readonly unread?: boolean;
    readonly terminalCount?: number;
    readonly lastActivityAt?: string | number | null;
  }

  export interface OrcaWorkspaceInfo {
    readonly id: string;
    readonly kind?: "worktree" | "folder";
    readonly name?: string;
    readonly project?: string | null;
    readonly projectId?: string | null;
    readonly hostId: string | null;
    readonly path: string;
    readonly branch?: string | null;
    readonly status?: OrcaWorkspaceStatus;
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

  export interface OrcaWorkspaceCreatedEvent {
    readonly workspaceId?: string;
    readonly workspaceListId?: string;
    readonly path?: string;
    readonly branch?: string | null;
    readonly name?: string;
    readonly project?: string | null;
    readonly projectId?: string | null;
    readonly hostId?: string | null;
    readonly kind?: "worktree" | "folder";
  }

  export interface OrcaWorkspaceRemovedEvent {
    readonly workspaceId?: string;
    readonly workspaceListId?: string;
    readonly path?: string;
    readonly hostId?: string | null;
  }

  export interface OrcaAgentStatusChangedEvent {
    readonly workspaceId?: string;
    readonly workspaceListId?: string;
    readonly state?: "working" | "blocked" | "waiting" | "done" | string;
    readonly sessionId?: string | null;
    readonly terminalId?: string | null;
    readonly agent?: string | null;
  }

  export interface OrcaStatusBarUpdateParams {
    readonly id: string;
    readonly text?: string;
    readonly icon?: string;
    readonly tone?: "neutral" | "accent" | "success" | "warning" | "danger";
    readonly tooltip?: string;
    readonly visible?: boolean;
  }

  export interface OrcaEditorOpenParams {
    readonly workspaceId: string;
    readonly path: string;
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
    readonly api?: OrcaApiVersion;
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
      on(event: "workspace.created", handler: (payload: OrcaWorkspaceCreatedEvent) => void | Promise<void>): OrcaDisposable | void;
      on(event: "workspace.removed", handler: (payload: OrcaWorkspaceRemovedEvent) => void | Promise<void>): OrcaDisposable | void;
      on(event: "agent.status.changed", handler: (payload: OrcaAgentStatusChangedEvent) => void | Promise<void>): OrcaDisposable | void;
      on(event: "workspace.changed", handler: (payload: OrcaWorkspaceChangedEvent) => void | Promise<void>): OrcaDisposable | void;
      on(event: string, handler: (payload: unknown) => void | Promise<void>): OrcaDisposable | void;
    };
    storage: {
      get(key: string): Promise<unknown>;
      set(key: string, value: unknown): Promise<void>;
      keys?(): Promise<readonly string[]>;
      delete?(key: string): Promise<void>;
    };
    settings?: {
      get(key: string): Promise<unknown>;
    };
  }
}

// Synced with Orca 1.4.304 catalog v4 official typings, tightened with OrcaTextNode
// for text-only components (Button, Badge, Link, Code) and Leaf (children?: never).
declare module "orca" {
  export type OrcaElement = { readonly $$typeof: symbol };
  export type OrcaTextNode =
    | string
    | number
    | boolean
    | null
    | undefined
    | readonly OrcaTextNode[];
  export type OrcaNode =
    | OrcaElement
    | string
    | number
    | boolean
    | null
    | undefined
    | readonly OrcaNode[];
  export type OrcaComponent<P> = (props: P) => OrcaNode;
  export type ReadonlyAtom<T> = { readonly __orcaAtom: T };
  export type Atom<T> = ReadonlyAtom<T> & { readonly __orcaWritable: true };
  export type Disposable = { dispose(): void };
  export type Theme = { readonly colorScheme: "light" | "dark" };
  export type JsonValue =
    | string
    | number
    | boolean
    | null
    | JsonValue[]
    | { [key: string]: JsonValue };

  export const Fragment: unique symbol;
  export function h(type: unknown, props: object | null, ...children: OrcaNode[]): OrcaElement;

  export type PersistScope = "memory" | "plugin" | "workspace" | "storage";
  export type AtomOptions<T> = {
    readonly persist?: PersistScope;
    readonly version?: number;
    readonly migrate?: (stored: JsonValue, fromVersion: number) => T;
  };
  export function atom<T>(initial: T): Atom<T>;
  export function atom<T>(key: string, initial: T, options?: AtomOptions<T>): Atom<T>;
  export function derived<T>(compute: () => T): ReadonlyAtom<T>;
  export function read<T>(atom: ReadonlyAtom<T>): T;
  export function set<T>(atom: Atom<T>, value: T): void;
  export function update<T>(atom: Atom<T>, updater: (previous: T) => T): void;
  export function mount(component: () => OrcaNode): void;

  export type PanelContext = {
    readonly subscriptions: Disposable[];
    readonly signal: AbortSignal;
    readonly visible: ReadonlyAtom<boolean>;
    readonly panel: { readonly id: string };
  };
  export type PanelSetup = (ctx: PanelContext) => void | (() => void);

  export type HostCallOptions = { readonly signal?: AbortSignal; readonly timeoutMs?: number };
  export type HostError = Error & { code: string; retryable: boolean; retryAfterMs?: number };
  export type HostMethods = {
    "workspace.readContext": {
      params: Record<string, never> | undefined;
      result: { workspaceId?: string; branch: string; displayName: string; terminals: { id: string; title?: string }[] } | null;
    };
    "notifications.show": { params: { title: string; body?: string }; result: { delivered: boolean } };
    "storage.get": { params: { key: string }; result: { value: JsonValue } };
    "storage.set": { params: { key: string; value: JsonValue }; result: { ok: true } };
    "storage.delete": { params: { key: string }; result: { ok: true } };
    "storage.keys": { params: Record<string, never> | undefined; result: { keys: string[] } };
    "secrets.get": { params: { key: string }; result: { value: string | null } };
    "secrets.set": { params: { key: string; value: string }; result: { ok: true } };
    "secrets.delete": { params: { key: string }; result: { ok: true } };
    "secrets.protection": { params: Record<string, never> | undefined; result: { status: "os-keyring" | "unavailable" } };
    "settings.get": { params: Record<string, never> | undefined; result: { settings: Record<string, JsonValue> } };
    "settings.set": { params: { key: string; value: JsonValue }; result: { ok: true } };
    "shell.openExternal": { params: { url: string }; result: { opened: boolean; reason?: "cancelled" | "consent-unavailable" } };
    "files.saveAs": { params: { suggestedName?: string; mimeType?: string; data: string | ArrayBuffer }; result: { status: "saved" | "cancelled" } };
    "plugin.request": { params: { name: string; input?: JsonValue; timeoutMs?: number }; result: { output: JsonValue } };
    "agents.list": {
      params: { workspaceId?: string } | undefined;
      result: {
        agents: {
          terminalId: string | null;
          title: string | null;
          agent: string | null;
          state: "working" | "blocked" | "waiting" | "done";
          stateStartedAt: number;
          sessionId?: string | null;
          task?: { title: string } | null;
        }[];
      };
    };
    "events.subscribe": {
      params: { event: "workspace.created" | "workspace.removed" | "agent.status.changed" | "workspace.changed" | "editor.typography.changed" };
      result: { ok: true };
    };
    "editor.readTypography": {
      params: Record<string, never> | undefined;
      result: {
        fontFamily: string;
        cssFontFamily: string;
        fontSize: number;
        fontWeight: string;
        lineHeight: number;
        fontLigatures: boolean;
        wordWrap: "on" | "off";
        minimap: boolean;
      };
    };
  };
  export type PluginEvents = {
    "workspace.created": { workspaceId: string; workspaceListId?: string; kind: "worktree" | "folder"; path: string; branch: string };
    "workspace.removed": { workspaceId: string; workspaceListId?: string; kind: "worktree" | "folder"; path: string };
    "agent.status.changed": {
      workspaceId: string | null;
      workspaceListId?: string;
      paneKey: string;
      terminalId?: string;
      title?: string;
      state: "working" | "blocked" | "waiting" | "done";
      receivedAt: number;
      mainAgent?: {
        state: "working" | "blocked" | "waiting" | "done";
        outcome?: "success" | "failure" | "cancellation" | "superseded" | "interruption" | "unconfirmed";
        stateStartedAt: number;
      };
      sessionId?: string;
    };
    "workspace.changed": {
      context: { workspaceId?: string; branch: string; displayName: string; terminals: { id: string; title?: string }[] } | null;
    };
    "editor.typography.changed": {
      fontFamily: string;
      cssFontFamily: string;
      fontSize: number;
      fontWeight: string;
      lineHeight: number;
      fontLigatures: boolean;
      wordWrap: "on" | "off";
      minimap: boolean;
    };
  };
  export type HostMethod = keyof HostMethods;
  export const host: {
    call<K extends HostMethod>(
      method: K,
      ...args: Record<string, never> extends HostMethods[K]["params"]
        ? [params?: HostMethods[K]["params"], options?: HostCallOptions]
        : [params: HostMethods[K]["params"], options?: HostCallOptions]
    ): Promise<HostMethods[K]["result"]>;
    has(method: string): boolean;
  };
  export const api: { readonly major: number; readonly minor: number };
  export const env: {
    readonly locale: string;
    readonly theme: Theme;
    readonly client: "desktop";
  };
  export const ui: {
    readonly catalog: number;
    has(component: string, prop?: string): boolean;
  };

  export const shell: {
    openExternal(url: string): Promise<HostMethods["shell.openExternal"]["result"]>;
  };
  export const files: {
    saveAs(options: HostMethods["files.saveAs"]["params"]): Promise<HostMethods["files.saveAs"]["result"]>;
  };
  export type OrcaEvents = {
    theme: { colorScheme: "light" | "dark" };
  } & PluginEvents;
  export function on<E extends keyof OrcaEvents>(
    event: E,
    handler: (payload: OrcaEvents[E]) => void,
  ): Disposable;

  export interface PluginRequests {}
  export interface PluginPanelEvents {}
  export type PluginRequestInput<K extends keyof PluginRequests> = PluginRequests[K] extends {
    input: infer I;
  }
    ? I
    : undefined;
  export type PluginRequestOutput<K extends keyof PluginRequests> = PluginRequests[K] extends {
    output: infer O;
  }
    ? O
    : null;
  export type PluginRequestOptions = { readonly signal?: AbortSignal; readonly timeoutMs?: number };
  export type PluginRequestArgs<K extends keyof PluginRequests> =
    undefined extends PluginRequestInput<K>
      ? [input?: PluginRequestInput<K>, options?: PluginRequestOptions]
      : [input: PluginRequestInput<K>, options?: PluginRequestOptions];
  export type Undeclared<N extends string, Declared> = N extends keyof Declared ? never : N;
  export type PluginBridgeApi = {
    request<K extends keyof PluginRequests>(
      name: K,
      ...args: PluginRequestArgs<K>
    ): Promise<PluginRequestOutput<K>>;
    request<Res = unknown>(
      name: string,
      input?: unknown,
      options?: PluginRequestOptions,
    ): Promise<Res>;
    on<K extends keyof PluginPanelEvents>(
      event: K,
      handler: (payload: PluginPanelEvents[K]) => void,
    ): Disposable;
    on(event: string, handler: (payload: unknown) => void): Disposable;
  };
  export type DataChange = { readonly key: string };
  export type StorageApi = {
    get(key: string): Promise<JsonValue | null>;
    set(key: string, value: JsonValue): Promise<void>;
    delete(key: string): Promise<void>;
    keys(): Promise<string[]>;
    onDidChange(listener: (change: DataChange) => void): Disposable;
  };
  export type SettingsApi = {
    get(): Promise<Record<string, JsonValue>>;
    get(key: string): Promise<JsonValue | undefined>;
    set(key: string, value: JsonValue): Promise<void>;
    onDidChange(listener: (change: DataChange) => void): Disposable;
  };
  export type SecretsApi = {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };
  export const plugin: PluginBridgeApi;
  export const storage: StorageApi;
  export const settings: SettingsApi;
  export const secrets: SecretsApi;

  export type Gap = "none" | "xs" | "sm" | "md" | "lg";
  export type Align = "start" | "center" | "end" | "stretch";
  export type Justify = "start" | "center" | "end" | "between";
  export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
  export type Size = "xs" | "sm" | "md";
  export type Variant = "solid" | "outline" | "ghost";
  export type Press = () => unknown;
  export type IconName =
    | "activity"
    | "bar-chart-3"
    | "bell"
    | "blocks"
    | "book"
    | "bot"
    | "bug"
    | "calendar"
    | "cloud"
    | "code"
    | "database"
    | "file-text"
    | "flag"
    | "folder"
    | "gauge"
    | "globe"
    | "hammer"
    | "layers"
    | "lightbulb"
    | "package"
    | "plug"
    | "puzzle"
    | "rocket"
    | "star"
    | "terminal"
    | "wrench"
    | "zap"
    | "add"
    | "remove"
    | "delete"
    | "edit"
    | "refresh"
    | "search"
    | "settings"
    | "check"
    | "close"
    | "info"
    | "warning"
    | "error"
    | "open-external"
    | "copy"
    | "download"
    | "upload"
    | "play"
    | "pause"
    | "stop"
    | "more"
    | "expand"
    | "collapse"
    | "next"
    | "filter"
    | "branch"
    | "file"
    | "agent"
    | "link";

  export type WithChildren = { readonly children?: OrcaNode };
  export type WithTextChildren = { readonly children?: OrcaTextNode };
  export type Leaf = { readonly children?: never };
  export type MaxHeight = "sm" | "md" | "lg" | "none";
  export type BoxLength = number | `${number}%`;

  export type StackProps = WithChildren & { readonly gap?: Gap; readonly align?: Align };
  export type RowProps = WithChildren & {
    readonly gap?: Gap;
    readonly align?: Align;
    readonly justify?: Justify;
    readonly wrap?: boolean;
  };
  export type TextProps = WithChildren & {
    readonly tone?: Tone;
    readonly muted?: boolean;
    readonly size?: Size;
    readonly weight?: "regular" | "medium" | "semibold";
    readonly truncate?: boolean;
  };
  export type HeadingProps = WithChildren & { readonly level?: 1 | 2 | 3 };
  export type ButtonProps = WithTextChildren & {
    readonly variant?: Variant;
    readonly tone?: Tone;
    readonly size?: Size;
    readonly icon?: IconName;
    readonly tooltip?: string;
    readonly disabled?: boolean;
    readonly onPress?: Press;
  };
  export type IconButtonProps = Leaf & {
    readonly icon: IconName;
    readonly label: string;
    readonly tooltip?: string;
    readonly variant?: Variant;
    readonly tone?: Tone;
    readonly size?: Size;
    readonly disabled?: boolean;
    readonly onPress?: Press;
  };
  export type BadgeProps = WithTextChildren & { readonly tone?: Tone };
  export type CardProps = WithChildren & { readonly title?: string; readonly description?: string };
  export type ListProps = WithChildren & { readonly label?: string };
  export type ListItemProps = WithChildren & {
    readonly title?: string;
    readonly description?: string;
    readonly icon?: IconName;
    readonly current?: boolean;
    readonly disabled?: boolean;
    readonly onPress?: Press;
  };
  export type InputProps = Leaf & {
    readonly label: string;
    readonly labelHidden?: boolean;
    readonly value?: string;
    readonly defaultValue?: string;
    readonly placeholder?: string;
    readonly type?: "text" | "search" | "password";
    readonly maxLength?: number;
    readonly invalid?: boolean;
    readonly disabled?: boolean;
    readonly onChange?: (value: string) => void;
    readonly onSubmit?: (value: string) => void;
  };
  export type SwitchProps = Leaf & {
    readonly label: string;
    readonly checked?: boolean;
    readonly defaultChecked?: boolean;
    readonly disabled?: boolean;
    readonly onChange?: (checked: boolean) => void;
  };
  export type SelectOption = {
    readonly value: string;
    readonly label: string;
    readonly disabled?: boolean;
  };
  export type SelectProps = Leaf & {
    readonly label: string;
    readonly labelHidden?: boolean;
    readonly value?: string;
    readonly defaultValue?: string;
    readonly placeholder?: string;
    readonly options: readonly SelectOption[];
    readonly disabled?: boolean;
    readonly onChange?: (value: string) => void;
  };
  export type SeparatorProps = Leaf & { readonly orientation?: "horizontal" | "vertical" };
  export type ProgressProps = Leaf & { readonly label: string; readonly labelHidden?: boolean; readonly value?: number };
  export type SpinnerProps = Leaf & { readonly label: string; readonly labelHidden?: boolean };
  export type EmptyStateProps = WithChildren & {
    readonly title: string;
    readonly description?: string;
    readonly icon?: IconName;
  };
  export type LinkProps = WithTextChildren & { readonly href?: string; readonly onPress?: Press };
  export type CodeProps = WithTextChildren & { readonly block?: boolean };

  export type TextareaProps = Leaf & {
    readonly label: string;
    readonly labelHidden?: boolean;
    readonly value?: string;
    readonly defaultValue?: string;
    readonly placeholder?: string;
    readonly rows?: number;
    readonly maxLength?: number;
    readonly invalid?: boolean;
    readonly disabled?: boolean;
    readonly onChange?: (value: string) => void;
    readonly onSubmit?: (value: string) => void;
  };
  export type CheckboxProps = Leaf & {
    readonly label: string;
    readonly description?: string;
    readonly checked?: boolean;
    readonly defaultChecked?: boolean;
    readonly disabled?: boolean;
    readonly onChange?: (checked: boolean) => void;
  };
  export type RadioOption = {
    readonly value: string;
    readonly label: string;
    readonly description?: string;
    readonly disabled?: boolean;
  };
  export type RadioGroupProps = Leaf & {
    readonly label: string;
    readonly labelHidden?: boolean;
    readonly value?: string;
    readonly defaultValue?: string;
    readonly options: readonly RadioOption[];
    readonly orientation?: "vertical" | "horizontal";
    readonly disabled?: boolean;
    readonly onChange?: (value: string) => void;
  };
  export type SliderProps = Leaf & {
    readonly label: string;
    readonly labelHidden?: boolean;
    readonly value?: number;
    readonly defaultValue?: number;
    readonly min?: number;
    readonly max?: number;
    readonly step?: number;
    readonly showValue?: boolean;
    readonly disabled?: boolean;
    readonly onChange?: (value: number) => void;
  };
  export type FieldProps = WithChildren & {
    readonly label: string;
    readonly description?: string;
    readonly error?: string;
    readonly required?: boolean;
  };
  export type TabsProps = WithChildren & {
    readonly label: string;
    readonly value?: string;
    readonly defaultValue?: string;
    readonly onChange?: (value: string) => void;
  };
  export type TabProps = WithChildren & {
    readonly value: string;
    readonly label: string;
    readonly icon?: IconName;
    readonly disabled?: boolean;
  };
  export type CollapsibleProps = WithChildren & {
    readonly title: string;
    readonly description?: string;
    readonly open?: boolean;
    readonly defaultOpen?: boolean;
    readonly disabled?: boolean;
    readonly onChange?: (open: boolean) => void;
  };
  export type ToolbarProps = WithChildren & { readonly label: string; readonly gap?: Gap };
  export type GridProps = WithChildren & {
    readonly columns?: 1 | 2 | 3 | 4 | 5 | 6;
    readonly minItemWidth?: "xs" | "sm" | "md" | "lg";
    readonly gap?: Gap;
  };
  export type CalloutProps = WithChildren & { readonly tone?: Tone; readonly title?: string; readonly icon?: IconName };
  export type SkeletonProps = Leaf & {
    readonly shape?: "text" | "block" | "circle";
    readonly lines?: number;
    readonly label?: string;
  };
  export type BoxProps = WithChildren & {
    readonly direction?: "row" | "column";
    readonly gap?: Gap;
    readonly padding?: Gap;
    readonly paddingX?: Gap;
    readonly paddingY?: Gap;
    readonly margin?: Gap;
    readonly align?: Align;
    readonly justify?: Justify;
    readonly wrap?: boolean;
    readonly grow?: boolean;
    readonly shrink?: boolean;
    readonly width?: BoxLength;
    readonly height?: BoxLength;
    readonly minWidth?: BoxLength;
    readonly minHeight?: BoxLength;
    readonly maxWidth?: BoxLength;
    readonly maxHeight?: BoxLength;
    readonly columns?: 1 | 2 | 3 | 4 | 5 | 6;
    readonly scroll?: "x" | "y" | "both";
    readonly border?: boolean | Tone;
    readonly radius?: "none" | "sm" | "md" | "lg" | "full";
    readonly background?: "none" | "muted" | "card" | Tone;
  };

  export type TableColumn = {
    readonly key: string;
    readonly label: string;
    readonly align?: "start" | "center" | "end";
    readonly width?: "auto" | "xs" | "sm" | "md" | "lg";
    readonly minWidth?: "auto" | "xs" | "sm" | "md";
    readonly hideBelow?: "sm" | "md";
    readonly sortable?: boolean;
  };
  export type RelativeTimeFormat = "long" | "short" | "duration";
  export type RelativeTimeCell = { readonly type: "relative"; readonly at: number; readonly format?: RelativeTimeFormat };
  export type TableCell = string | number | boolean | null | RelativeTimeCell;
  export type TableRow = { readonly key: string; readonly cells: Record<string, TableCell>; readonly disabled?: boolean };
  export type TableSort = { readonly column: string; readonly direction: "asc" | "desc" };
  export type TableProps = Leaf & {
    readonly label: string;
    readonly columns: readonly TableColumn[];
    readonly rows: readonly TableRow[];
    readonly sort?: TableSort;
    readonly selectionMode?: "none" | "single" | "multiple";
    readonly selected?: readonly string[];
    readonly defaultSelected?: readonly string[];
    readonly hasMore?: boolean;
    readonly loading?: boolean;
    readonly emptyText?: string;
    readonly maxHeight?: MaxHeight;
    readonly onSortChange?: (sort: TableSort) => void;
    readonly onSelectionChange?: (selection: { keys: string[] }) => void;
    readonly onRowAction?: (row: { key: string }) => void;
    readonly onLoadMore?: () => void;
  };
  export type TreeItem = {
    readonly key: string;
    readonly label: string;
    readonly description?: string;
    readonly icon?: IconName;
    readonly disabled?: boolean;
    readonly hasChildren?: boolean;
    readonly children?: readonly TreeItem[];
  };
  export type TreeProps = Leaf & {
    readonly label: string;
    readonly items: readonly TreeItem[];
    readonly selected?: string;
    readonly defaultSelected?: string;
    readonly expanded?: readonly string[];
    readonly defaultExpanded?: readonly string[];
    readonly maxHeight?: MaxHeight;
    readonly onSelect?: (item: { key: string }) => void;
    readonly onToggle?: (item: { key: string; expanded: boolean }) => void;
    readonly onAction?: (item: { key: string }) => void;
  };
  export type MarkdownProps = Leaf & { readonly content: string };
  export type CodeViewProps = Leaf & {
    readonly code: string;
    readonly language?: string;
    readonly label?: string;
    readonly lineNumbers?: boolean;
    readonly wrap?: boolean;
    readonly maxHeight?: MaxHeight;
  };
  export type ImageProps = Leaf & {
    readonly src: string;
    readonly alt: string;
    readonly size?: "xs" | "sm" | "md" | "lg" | "full";
    readonly fit?: "contain" | "cover";
    readonly rounded?: boolean;
  };
  export type KeyValueItem = {
    readonly label: string;
    readonly value: string | number | boolean | null;
    readonly tone?: Tone;
    readonly code?: boolean;
  };
  export type KeyValueProps = Leaf & { readonly label?: string; readonly items: readonly KeyValueItem[] };
  export type RelativeTimeProps = Leaf & {
    readonly at: number;
    readonly format?: RelativeTimeFormat;
    readonly tone?: Tone;
    readonly muted?: boolean;
  };

  export const Stack: OrcaComponent<StackProps>;
  export const Row: OrcaComponent<RowProps>;
  export const Text: OrcaComponent<TextProps>;
  export const Heading: OrcaComponent<HeadingProps>;
  export const Button: OrcaComponent<ButtonProps>;
  export const IconButton: OrcaComponent<IconButtonProps>;
  export const Badge: OrcaComponent<BadgeProps>;
  export const Card: OrcaComponent<CardProps>;
  export const List: OrcaComponent<ListProps>;
  export const ListItem: OrcaComponent<ListItemProps>;
  export const Input: OrcaComponent<InputProps>;
  export const Switch: OrcaComponent<SwitchProps>;
  export const Select: OrcaComponent<SelectProps>;
  export const Separator: OrcaComponent<SeparatorProps>;
  export const Progress: OrcaComponent<ProgressProps>;
  export const Spinner: OrcaComponent<SpinnerProps>;
  export const EmptyState: OrcaComponent<EmptyStateProps>;
  export const Link: OrcaComponent<LinkProps>;
  export const Code: OrcaComponent<CodeProps>;
  export const Textarea: OrcaComponent<TextareaProps>;
  export const Checkbox: OrcaComponent<CheckboxProps>;
  export const RadioGroup: OrcaComponent<RadioGroupProps>;
  export const Slider: OrcaComponent<SliderProps>;
  export const Field: OrcaComponent<FieldProps>;
  export const Tabs: OrcaComponent<TabsProps>;
  export const Tab: OrcaComponent<TabProps>;
  export const Collapsible: OrcaComponent<CollapsibleProps>;
  export const Toolbar: OrcaComponent<ToolbarProps>;
  export const Grid: OrcaComponent<GridProps>;
  export const Callout: OrcaComponent<CalloutProps>;
  export const Skeleton: OrcaComponent<SkeletonProps>;
  export const Box: OrcaComponent<BoxProps>;
  export const RelativeTime: OrcaComponent<RelativeTimeProps>;
  export const Table: OrcaComponent<TableProps>;
  export const Tree: OrcaComponent<TreeProps>;
  export const Markdown: OrcaComponent<MarkdownProps>;
  export const CodeView: OrcaComponent<CodeViewProps>;
  export const Image: OrcaComponent<ImageProps>;
  export const KeyValue: OrcaComponent<KeyValueProps>;

  export type ComponentName =
    | "Stack"
    | "Row"
    | "Text"
    | "Heading"
    | "Button"
    | "IconButton"
    | "Badge"
    | "Card"
    | "List"
    | "ListItem"
    | "Input"
    | "Switch"
    | "Select"
    | "Separator"
    | "Progress"
    | "Spinner"
    | "EmptyState"
    | "Link"
    | "Code"
    | "Textarea"
    | "Checkbox"
    | "RadioGroup"
    | "Slider"
    | "Field"
    | "Tabs"
    | "Tab"
    | "Collapsible"
    | "Toolbar"
    | "Grid"
    | "Table"
    | "Tree"
    | "Markdown"
    | "CodeView"
    | "Image"
    | "KeyValue"
    | "Callout"
    | "Skeleton"
    | "RelativeTime"
    | "Box";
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
  export function defineCheck<
    S extends Record<
      string,
      {
        readonly storage?: Record<string, unknown>;
        readonly requests?: Record<string, unknown>;
      }
    >,
  >(scenarios: S): S;
}

// Ambient JSX namespace for tsconfig.json `jsx: "preserve"` so `tsc --noEmit`
// typechecks Orca component props, children policies, and forbids DOM tags.
declare namespace JSX {
  type Element = import("orca").OrcaElement;
  type ElementType = (props: never) => import("orca").OrcaNode;
  type ElementChildrenAttribute = { children: unknown };
  type IntrinsicAttributes = { key?: string | number };
  type IntrinsicElements = {};
}
