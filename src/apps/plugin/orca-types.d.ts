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
  export function atom<T>(
    key: string,
    initial: T,
    opts?: {
      readonly persist?: "memory" | "plugin" | "workspace" | "storage";
      readonly version?: number;
      readonly migrate?: (stored: unknown, fromVersion: number) => T;
    },
  ): Atom<T>;
  export function derived<T>(fn: () => T): ReadonlyAtom<T>;
  export function read<T>(a: ReadonlyAtom<T>): T;
  export function set<T>(a: Atom<T>, value: T): void;
  export function update<T>(a: Atom<T>, fn: (prev: T) => T): void;
  export const api: { readonly major: number; readonly minor: number };
  export const host: {
    call(method: string, params?: Record<string, unknown>): Promise<unknown>;
    has?(method: string): boolean;
  };
  export const ui: {
    readonly catalog: number;
    has?(component: string): boolean;
  };
  export function on(event: string, cb: (payload: unknown) => void): Disposable;
  export const shell: {
    openExternal(url: string): Promise<void>;
  };
  export const env: {
    readonly locale: string;
    readonly theme: { readonly colorScheme: "light" | "dark" };
    readonly client: "desktop";
  };
  export const plugin: {
    request<Res = unknown>(method: string, payload?: unknown, opts?: { readonly timeoutMs?: number }): Promise<Res>;
    on(event: string, cb: (payload: unknown) => void): Disposable;
  };
  export type OrcaGap = "none" | "xs" | "sm" | "md" | "lg";
  export type OrcaTone = "neutral" | "accent" | "success" | "warning" | "danger";
  export type OrcaAlign = "start" | "center" | "end" | "stretch" | "baseline";
  export type OrcaJustify = "start" | "center" | "end" | "between" | "around";
  export type OrcaRadius = "none" | "sm" | "md" | "lg" | "full";
  export type OrcaPress = () => void | Promise<void>;

  export interface OrcaCommonProps {
    readonly key?: string | number;
    readonly testId?: string;
    readonly children?: unknown;
  }

  export interface StackProps extends OrcaCommonProps {
    readonly gap?: OrcaGap;
    readonly align?: "start" | "center" | "end" | "stretch";
  }

  export interface RowProps extends OrcaCommonProps {
    readonly gap?: OrcaGap;
    readonly align?: OrcaAlign;
    readonly justify?: OrcaJustify;
    readonly wrap?: boolean;
  }

  export interface BoxProps extends OrcaCommonProps {
    readonly direction?: "row" | "column";
    readonly gap?: OrcaGap;
    readonly padding?: OrcaGap;
    readonly paddingX?: OrcaGap;
    readonly paddingY?: OrcaGap;
    readonly margin?: OrcaGap;
    readonly align?: OrcaAlign;
    readonly justify?: OrcaJustify;
    readonly wrap?: boolean;
    readonly grow?: boolean;
    readonly shrink?: boolean;
    readonly width?: number | string;
    readonly height?: number | string;
    readonly minWidth?: number | string;
    readonly maxWidth?: number | string;
    readonly maxHeight?: number | string;
    readonly minHeight?: number | string;
    readonly columns?: 1 | 2 | 3 | 4 | 5 | 6;
    readonly scroll?: "x" | "y" | "both";
    readonly border?: boolean | OrcaTone;
    readonly radius?: OrcaRadius;
    readonly background?: "none" | "card" | "muted" | OrcaTone;
  }

  export interface HeadingProps extends OrcaCommonProps {
    readonly level?: 1 | 2 | 3;
  }

  export interface TextProps extends OrcaCommonProps {
    readonly size?: "xs" | "sm" | "md";
    readonly weight?: "regular" | "medium" | "semibold";
    readonly tone?: OrcaTone;
    readonly muted?: boolean;
    readonly truncate?: boolean;
  }

  export interface BadgeProps extends OrcaCommonProps {
    readonly tone?: OrcaTone;
  }

  export interface ButtonProps extends OrcaCommonProps {
    readonly variant?: "solid" | "outline" | "ghost";
    readonly tone?: OrcaTone;
    readonly size?: "xs" | "sm" | "md";
    readonly icon?: string;
    readonly disabled?: boolean;
    readonly tooltip?: string;
    readonly onPress?: OrcaPress;
  }

  export interface TabsProps extends OrcaCommonProps {
    readonly value?: string;
    readonly defaultValue?: string;
    readonly label?: string;
    readonly onChange?: (value: string) => void;
  }

  export interface TabProps extends OrcaCommonProps {
    readonly value: string;
    readonly label: string;
    readonly icon?: string;
    readonly disabled?: boolean;
  }

  export interface CalloutProps extends OrcaCommonProps {
    readonly tone?: OrcaTone;
    readonly title?: string;
  }

  export interface ListProps extends OrcaCommonProps {
    readonly label?: string;
  }

  export interface ListItemProps extends OrcaCommonProps {
    readonly title?: string;
    readonly description?: string;
    readonly icon?: string;
    readonly current?: boolean;
    readonly disabled?: boolean;
    readonly onPress?: OrcaPress;
  }

  export interface EmptyStateProps extends OrcaCommonProps {
    readonly title: string;
    readonly description?: string;
    readonly icon?: string;
  }

  export interface SpinnerProps extends OrcaCommonProps {
    readonly label?: string;
    readonly labelHidden?: boolean;
    readonly size?: "xs" | "sm" | "md";
  }

  export interface SeparatorProps {
    readonly key?: string | number;
    readonly orientation?: "horizontal" | "vertical";
  }

  export interface IconButtonProps extends OrcaCommonProps {
    readonly icon: string;
    readonly label: string;
    readonly tooltip?: string;
    readonly variant?: "solid" | "outline" | "ghost";
    readonly tone?: OrcaTone;
    readonly size?: "xs" | "sm" | "md";
    readonly disabled?: boolean;
    readonly onPress?: OrcaPress;
  }

  export interface SelectOption {
    readonly value: string;
    readonly label: string;
    readonly disabled?: boolean;
  }

  export interface SelectProps extends OrcaCommonProps {
    readonly label: string;
    readonly labelHidden?: boolean;
    readonly value?: string;
    readonly placeholder?: string;
    readonly options: readonly SelectOption[];
    readonly disabled?: boolean;
    readonly onChange?: (value: string) => void;
  }

  export interface SwitchProps extends OrcaCommonProps {
    readonly label: string;
    readonly checked?: boolean;
    readonly disabled?: boolean;
    readonly onChange?: (checked: boolean) => void;
  }

  export interface InputProps extends OrcaCommonProps {
    readonly label: string;
    readonly labelHidden?: boolean;
    readonly type?: "text" | "search" | "number" | "password";
    readonly value?: string;
    readonly placeholder?: string;
    readonly disabled?: boolean;
    readonly onChange?: (value: string) => void;
  }

  export interface ImageProps extends OrcaCommonProps {
    readonly src: string;
    readonly alt: string;
    readonly size?: "xs" | "sm" | "md" | "lg" | "full";
    readonly fit?: "contain" | "cover" | "fill" | "none" | "scale-down";
  }

  export interface KeyValueItem {
    readonly label: string;
    readonly value: string;
    readonly code?: boolean;
  }

  export interface KeyValueProps extends OrcaCommonProps {
    readonly items: readonly KeyValueItem[];
  }

  export interface CollapsibleProps extends OrcaCommonProps {
    readonly title: string;
    readonly description?: string;
    readonly defaultOpen?: boolean;
  }

  export interface RelativeTimeProps {
    readonly key?: string | number;
    readonly at: number;
    readonly format?: "long" | "short" | "duration";
    readonly tone?: OrcaTone;
    readonly muted?: boolean;
  }

  export interface SkeletonProps {
    readonly key?: string | number;
    readonly shape?: "text" | "block" | "circle";
    readonly lines?: number;
    readonly label?: string;
  }

  export interface FieldProps extends OrcaCommonProps {
    readonly label: string;
    readonly description?: string;
    readonly error?: string;
    readonly required?: boolean;
  }

  export interface ToolbarProps extends OrcaCommonProps {
    readonly label: string;
    readonly gap?: OrcaGap;
  }

  export interface LinkProps extends OrcaCommonProps {
    readonly href: string;
    readonly label?: string;
    readonly tone?: OrcaTone;
  }

  export interface MarkdownProps extends OrcaCommonProps {
    readonly content: string;
  }

  export function Stack(props: StackProps): unknown;
  export function Row(props: RowProps): unknown;
  export function Box(props: BoxProps): unknown;
  export function Grid(props: Record<string, unknown>): unknown;
  export function Heading(props: HeadingProps): unknown;
  export function Text(props: TextProps): unknown;
  export function Code(props: Record<string, unknown>): unknown;
  export function Badge(props: BadgeProps): unknown;
  export function Button(props: ButtonProps): unknown;
  export function IconButton(props: IconButtonProps): unknown;
  export function Image(props: ImageProps): unknown;
  export function Input(props: InputProps): unknown;
  export function Switch(props: SwitchProps): unknown;
  export function Select(props: SelectProps): unknown;
  export function Slider(props: Record<string, unknown>): unknown;
  export function Tabs(props: TabsProps): unknown;
  export function Tab(props: TabProps): unknown;
  export function Card(props: Record<string, unknown>): unknown;
  export function Callout(props: CalloutProps): unknown;
  export interface CodeViewProps extends OrcaCommonProps {
    readonly code: string;
    readonly language?: string;
    readonly maxHeight?: "xs" | "sm" | "md" | "lg";
    readonly wrap?: boolean;
  }

  export function CodeView(props: CodeViewProps): unknown;
  export function Collapsible(props: CollapsibleProps): unknown;
  export function KeyValue(props: KeyValueProps): unknown;
  export function List(props: ListProps): unknown;
  export function ListItem(props: ListItemProps): unknown;
  export function EmptyState(props: EmptyStateProps): unknown;
  export function Spinner(props: SpinnerProps): unknown;
  export function Skeleton(props: SkeletonProps): unknown;
  export function RelativeTime(props: RelativeTimeProps): unknown;
  export function Field(props: FieldProps): unknown;
  export function Toolbar(props: ToolbarProps): unknown;
  export function Separator(props: SeparatorProps): unknown;
  export function Link(props: LinkProps): unknown;
  export function Markdown(props: MarkdownProps): unknown;
  export const files: {
    saveAs(options: {
      readonly suggestedName?: string;
      readonly mimeType?: string;
      readonly data: string | ArrayBuffer;
    }): Promise<{ readonly status: "saved" | "cancelled" }>;
  };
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
